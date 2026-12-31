import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type postgres from 'postgres'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { CLEAN_SOUND_CREDITS, creditsMode, MAX_CLIP_MS } from '@/lib/credits'
import { reachesPast, STEPS, STRENGTHS, type CleanSoundView, type CleanStep, type CleanStrength, type CleanVersion } from '@/lib/shared/cleanSound'
import { sameChoice } from '@/modules/editor/enhance'
import { ensureCreditsSchema, ensureFreeGrant, linkJob, release, reserve } from './credits'

// ── Clean sound (the editor's tool, SOUND_ENHANCE=on) ───────────────────────────
// Opening the panel has the clip's sound listened to (measure: free, once for the clip as it is cut). A press queues a clean_sound job
// for the steps asked for; the worker (jobs/clean_sound.ts) keeps the result as a version beside the clip (clips.clean_sound). The
// video is never changed: stepping back turns a version off, and one made before is put on again at once, with no job and no credits.

export const cleanSoundOn = (env: Record<string, string | undefined> = process.env) => (env.SOUND_ENHANCE ?? '').trim().toLowerCase() === 'on'
/** Clips one person can have cleaned (and, apart from that, listened to) at the same time */
const AT_ONCE = 3
/** A press not heard from for this long has stopped */
const STUCK_MS = 15 * 60_000
/** A clip cut this near to how it was when it was listened to needs no new listen */
const SAME_CUT_MS = 2000
const STOPPED = 'Cleaning the sound stopped before it was done. Nothing was changed. Try again.'
const UNHEARD = 'The sound of this clip could not be listened to this time. Try again.'
const NOT_READY = 'Clean sound is not ready on the server yet. Try again later.'

type Status = 'queued' | 'running' | 'done' | 'failed'
type Run = { id: string; status: Status; step?: string; strength: CleanStrength; steps: CleanStep[]; changed?: boolean; said?: string[]; error?: string; at: string }
type Sound = CleanVersion & { key: string; on: boolean; before?: { lufs?: number }; after?: { lufs?: number } }
type Measure = { id: string; status: Status; from_ms: number; to_ms: number; at: string; error?: string } & Partial<Pick<NonNullable<CleanSoundView['measure']>, 'strength' | 'steps' | 'nothing'>>
/** The worker's lib/cleanSound.ts CleanSoundState */
export type State = { run: Run | null; sound: Sound | null; kept?: Sound[]; trail?: string[]; at?: number; measure?: Measure | null }

const fail = (message: string, status: number, more: object = {}) => Object.assign(new Error(message), { status, expose: true, ...more })
const missing = (e: unknown) => ['42703', '23514'].includes((e as { code?: string })?.code ?? '')
const signGet = (key: string) => getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 43200 })
const going = (s: Status | undefined) => s === 'queued' || s === 'running'

async function ownClip(userId: string, clipId: string, tx?: postgres.TransactionSql) {
  if (!cleanSoundOn()) throw fail('Not found', 404)
  // (inside a change: held until it is done, so two at once never write over each other)
  const [c] = await (tx ?? sql)<{ user_id: string; start_ms: number; end_ms: number; state: State | null }[]>`
    SELECT v.user_id, c.start_ms, c.end_ms, to_jsonb(c)->'clean_sound' AS state FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId} ${tx ? tx`FOR UPDATE OF c` : sql``}`
  if (!c) throw fail('Clip not found', 404)
  if (c.user_id !== userId) throw fail('Forbidden', 403)
  return c
}

/** Whether what was asked of the worker will never be answered: not heard from for long, or its job was given up */
async function lost(r: { id: string; status: Status; at: string }, db: postgres.Sql | postgres.TransactionSql = sql): Promise<boolean> {
  return going(r.status) && (Date.now() - Date.parse(r.at) > STUCK_MS
    || (await db`SELECT 1 FROM jobs WHERE type = 'clean_sound' AND payload->>'run_id' = ${r.id} AND status = 'failed'`).length > 0)
}

const versionOf = (s: Sound): CleanVersion => ({ id: s.id, steps: s.steps, strength: s.strength, said: s.said, start_ms: s.start_ms, end_ms: s.end_ms })
const mine = (clipId: string, state: State | null) => (state?.kept ?? []).filter(k => k.key.startsWith(`clips/${clipId}/clean/`))

/** What the editor shows and plays, from a clip's own record */
export async function cleanSoundView(clipId: string, state: State | null, credits = CLEAN_SOUND_CREDITS): Promise<CleanSoundView> {
  const r = state?.run, m = state?.measure, kept = mine(clipId, state), byId = new Map(kept.map(k => [k.id, k]))
  const [dead, deaf] = await Promise.all([r ? lost(r) : false, m ? lost(m) : false])
  const trail = (state?.trail ?? []).flatMap(id => byId.get(id) ?? []), s = state?.sound && byId.get(state.sound.id)
  return {
    run: r ? { id: r.id, status: dead ? 'failed' : r.status, step: r.step ?? null, changed: r.changed ?? null, said: r.said ?? [], error: dead ? STOPPED : r.error ?? null } : null,
    sound: s ? { ...versionOf(s), url: await signGet(s.key), before_lufs: s.before?.lufs ?? null, after_lufs: s.after?.lufs ?? null } : null,
    trail: trail.map(versionOf), at: state?.at ?? 0, kept: kept.map(versionOf),
    measure: m ? { status: deaf ? 'failed' : m.status, strength: m.strength ?? 'normal', steps: m.steps ?? [], nothing: m.nothing ?? '', error: deaf ? UNHEARD : m.error ?? null } : null,
    price: creditsMode() !== 'off' && credits > 0 ? credits : null,
  }
}
/** The page's first view: nothing known yet */
export const NO_CLEAN_SOUND: CleanSoundView = { run: null, sound: null, trail: [], at: 0, kept: [], measure: null, price: null }

export async function getCleanSound(userId: string, clipId: string): Promise<CleanSoundView> {
  return cleanSoundView(clipId, (await ownClip(userId, clipId)).state)
}

type Body = { start_ms?: unknown; end_ms?: unknown; strength?: unknown; steps?: unknown; pay?: unknown }
/** The clip as it is in the editor: [start_ms, end_ms] of the source video */
function cutOf(clip: { start_ms: number; end_ms: number }, body: Body) {
  let start = Number(body.start_ms), end = Number(body.end_ms)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { start = clip.start_ms; end = clip.end_ms }
  if (end - start > MAX_CLIP_MS + 60_000) throw fail(`Clean sound works on clips up to ${MAX_CLIP_MS / 60_000} minutes. Trim the clip and press it again.`, 400)
  return { start_ms: Math.max(0, Math.round(start)), end_ms: Math.round(end) }
}

/**
 * One change of the clip's record at a time for one person, the job (and its credits) in the same transaction. All that `fn` asks goes
 * through its tx: a second connection asked for while others wait for the lock would be waited for for ever
 */
async function change(userId: string, clipId: string, fn: (tx: postgres.TransactionSql, clip: Awaited<ReturnType<typeof ownClip>>) => Promise<Partial<State> | null>) {
  try {
    await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`clean_sound:${userId}`}))`
      const patch = await fn(tx, await ownClip(userId, clipId, tx))
      if (patch) await tx`UPDATE clips SET clean_sound = coalesce(nullif(clean_sound, 'null'), '{"run": null, "sound": null}') || ${tx.json(patch as never)} WHERE id = ${clipId}`
    })
  } catch (e) {
    if (missing(e)) throw fail(NOT_READY, 503)
    throw e
  }
}
async function queue(tx: postgres.TransactionSql, userId: string, payload: Record<string, unknown>): Promise<string> {
  const listen = payload.measure === true
  const [{ n }] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM jobs WHERE type = 'clean_sound' AND status IN ('queued', 'processing') AND payload->>'user_id' = ${userId} AND (payload->>'measure' = 'true') IS ${listen ? tx`TRUE` : tx`NOT TRUE`}`
  if (n >= AT_ONCE) throw fail(`${AT_ONCE} clips are being ${listen ? 'listened to' : 'cleaned'} already. Try again when one is done.`, 429)
  const [job] = await tx<{ id: string }[]>`INSERT INTO jobs (type, payload, status) VALUES ('clean_sound', ${tx.json({ ...payload, user_id: userId } as never)}, 'queued') RETURNING id`
  return job.id
}

/** Have the clip listened to, for what to suggest. Free, and once: asked again for the same cut it is what was heard then */
export async function measureCleanSound(userId: string, clipId: string, body: Body = {}): Promise<CleanSoundView> {
  await change(userId, clipId, async (tx, clip) => {
    const cut = cutOf(clip, body), m = clip.state?.measure
    if (m && m.status !== 'failed' && !await lost(m, tx) && Math.abs(m.from_ms - cut.start_ms) <= SAME_CUT_MS && Math.abs(m.to_ms - cut.end_ms) <= SAME_CUT_MS) return null
    const id = crypto.randomUUID()
    await queue(tx, userId, { clip_id: clipId, run_id: id, ...cut, measure: true })
    return { measure: { id, status: 'queued', from_ms: cut.start_ms, to_ms: cut.end_ms, at: new Date().toISOString() } }
  })
  return getCleanSound(userId, clipId)
}

const TRAIL = 20
/** A version made before, put on again: a new step of the trail (the worker's lib/cleanSound.ts withVersion does the same for a new one) */
const puttingOn = (s: State, v: Sound): Partial<State> => {
  const trail = [...(s.trail ?? []).slice(0, s.at ?? 0), v.id].slice(-TRAIL)
  return { sound: { ...v, on: true }, trail, at: trail.length, kept: [...(s.kept ?? []).filter(k => k.id !== v.id), v] }
}

/**
 * Do these steps to the clip's own sound. One at a time: a press while one works is that one. The same steps made before are put on
 * again, at once and free. pay: the price its button showed; `credits` is what it costs (a test's own)
 */
export async function startCleanSound(userId: string, clipId: string, body: Body, credits = CLEAN_SOUND_CREDITS): Promise<CleanSoundView> {
  const steps = STEPS.map(s => s.id).filter(id => Array.isArray(body.steps) && body.steps.includes(id))
  const strength = STRENGTHS.some(s => s.id === body.strength) ? body.strength as CleanStrength : 'normal'
  if (!steps.length) throw fail('Pick at least one thing to do.', 400)
  if (creditsMode() !== 'off' && credits > 0) { await ensureCreditsSchema(); await ensureFreeGrant(userId) }
  await change(userId, clipId, async (tx, clip) => {
    const cut = cutOf(clip, body), s = clip.state
    if (s?.run && going(s.run.status) && !await lost(s.run, tx)) return null
    const before = mine(clipId, s).filter(k => sameChoice(k, { steps, strength }) && !reachesPast(k, cut)).at(-1)
    if (before) return before.id === s!.sound?.id ? null : { ...puttingOn(s!, before), run: null }
    if (credits > 0 && creditsMode() === 'on' && body.pay !== credits) {
      throw fail(`This costs ${credits} credit${credits === 1 ? '' : 's'}. They come back only if nothing is made.`, 402, { code: 'clean_sound_cost', credits })
    }
    const id = crypto.randomUUID()
    const hold = credits > 0 ? await reserve(userId, { amount: credits, refType: 'clean_sound', refId: clipId, note: steps.map(x => STEPS.find(y => y.id === x)!.name).join(', ') }, tx) : null
    const job = await queue(tx, userId, { clip_id: clipId, run_id: id, ...cut, strength, steps })
    if (hold) await linkJob(hold.id, job, tx)
    return { run: { id, status: 'queued', strength, steps, at: new Date().toISOString() } }
  })
  return getCleanSound(userId, clipId)
}

/**
 * Back and forward: `at` versions of the trail are on, 0 is the clip's own sound, untouched. Or the version by its id (the editor's own
 * undo knows it by that). Nothing is made again and nothing is paid or given back
 */
export async function goToCleanSound(userId: string, clipId: string, to: { at?: unknown; id?: unknown }): Promise<CleanSoundView> {
  await change(userId, clipId, async (_, clip) => {
    const s = clip.state, kept = mine(clipId, s)
    let at = Number(to.at)
    if (to.id !== undefined) {
      const v = kept.find(k => k.id === to.id)
      if (to.id !== null && !v) throw fail('That sound is not on this clip any more.', 409)
      at = v ? (s!.trail ?? []).lastIndexOf(v.id) + 1 : 0
      if (v && !at) return puttingOn(s!, v)
    }
    if (!Number.isInteger(at) || at < 0 || at > (s?.trail?.length ?? 0)) throw fail('That sound is not on this clip any more.', 409)
    const v = at ? kept.find(k => k.id === s!.trail![at - 1]) : null
    if (v === undefined) throw fail('That sound is not on this clip any more.', 409)
    // (moved on: what the last press said is about a sound that is not the one playing any more)
    return s ? { at, sound: v && { ...v, on: true }, ...(going(s.run?.status) ? {} : { run: null }) } : null
  })
  return getCleanSound(userId, clipId)
}

/** Stop: the press is forgotten and its credits go back, so whatever the worker still does is not kept. What the clip played stays */
export async function stopCleanSound(userId: string, clipId: string): Promise<CleanSoundView> {
  if (creditsMode() !== 'off') await ensureCreditsSchema()
  await change(userId, clipId, async (tx, clip) => {
    const r = clip.state?.run
    if (!r || !going(r.status)) return null
    if (creditsMode() !== 'off') {
      const holds = await tx<{ id: string }[]>`SELECT h.id FROM credit_holds h JOIN jobs j ON j.id = h.job_id WHERE h.status = 'held' AND j.payload->>'run_id' = ${r.id}`
      for (const h of holds) await release(h.id, tx)
    }
    await tx`DELETE FROM jobs WHERE type = 'clean_sound' AND payload->>'run_id' = ${r.id} AND status = 'queued'`
    return { run: null }
  })
  return getCleanSound(userId, clipId)
}
