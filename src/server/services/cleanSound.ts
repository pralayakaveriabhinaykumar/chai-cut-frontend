import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { MAX_CLIP_MS } from '@/lib/credits'
import { STRENGTHS, type CleanSoundView, type CleanStrength } from '@/lib/shared/cleanSound'

// ── Clean sound (the editor's tool, SOUND_ENHANCE=on) ───────────────────────────
// A press queues a clean_sound job; the worker (jobs/clean_sound.ts) measures the clip's sound, cleans what needs it and keeps the
// result beside the clip (clips.clean_sound: the last press, and the cleaned file). The video is never changed: Undo turns the file off.

export const cleanSoundOn = (env: Record<string, string | undefined> = process.env) => (env.SOUND_ENHANCE ?? '').trim().toLowerCase() === 'on'
/** Clips one person can have cleaned at the same time */
const AT_ONCE = 3
/** A press not heard from for this long has stopped */
const STUCK_MS = 15 * 60_000
const STOPPED = 'Cleaning the sound stopped before it was done. Nothing was changed. Try again.'
const NOT_READY = 'Clean sound is not ready on the server yet. Try again later.'

type Run = { id: string; status: 'queued' | 'running' | 'done' | 'failed'; step?: string; strength: CleanStrength; voice_only: boolean; changed?: boolean; said?: string[]; error?: string; at: string }
type Sound = { id: string; key: string; on: boolean; start_ms: number; end_ms: number; strength: CleanStrength; voice_only: boolean; said: string[]; before?: { lufs?: number }; after?: { lufs?: number } }
type State = { run: Run | null; sound: Sound | null }

const fail = (message: string, status: number) => Object.assign(new Error(message), { status, expose: true })
const missing = (e: unknown) => ['42703', '23514'].includes((e as { code?: string })?.code ?? '')
const signGet = (key: string) => getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 43200 })

async function ownClip(userId: string, clipId: string) {
  if (!cleanSoundOn()) throw fail('Not found', 404)
  const [c] = await sql<{ user_id: string; start_ms: number; end_ms: number; state: State | null }[]>`
    SELECT v.user_id, c.start_ms, c.end_ms, to_jsonb(c)->'clean_sound' AS state FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
  if (!c) throw fail('Clip not found', 404)
  if (c.user_id !== userId) throw fail('Forbidden', 403)
  return c
}

/** What the editor shows and plays, from a clip's own record */
export async function cleanSoundView(clipId: string, state: State | null): Promise<CleanSoundView> {
  const r = state?.run, s = state?.sound
  const going = r?.status === 'queued' || r?.status === 'running'
  const stuck = going && Date.now() - Date.parse(r!.at) > STUCK_MS
  // (a job that died without a word: the queue gave it up)
  const dead = going && !stuck && (await sql`SELECT 1 FROM jobs WHERE type = 'clean_sound' AND payload->>'run_id' = ${r!.id} AND status = 'failed'`).length > 0
  return {
    run: r ? { id: r.id, status: stuck || dead ? 'failed' : r.status, step: r.step ?? null, strength: r.strength, voice_only: r.voice_only, changed: r.changed ?? null, said: r.said ?? [], error: stuck || dead ? STOPPED : r.error ?? null } : null,
    sound: s?.key.startsWith(`clips/${clipId}/clean/`)
      ? { id: s.id, url: await signGet(s.key), on: s.on, start_ms: s.start_ms, end_ms: s.end_ms, strength: s.strength, voice_only: s.voice_only, said: s.said, before_lufs: s.before?.lufs ?? null, after_lufs: s.after?.lufs ?? null } : null,
  }
}

export async function getCleanSound(userId: string, clipId: string): Promise<CleanSoundView> {
  return cleanSoundView(clipId, (await ownClip(userId, clipId)).state)
}

/** Clean the clip as it is in the editor: [start_ms, end_ms] of the source video. One at a time: a press while one runs is that one */
export async function startCleanSound(userId: string, clipId: string, body: { start_ms?: unknown; end_ms?: unknown; strength?: unknown; voice_only?: unknown }): Promise<CleanSoundView> {
  const clip = await ownClip(userId, clipId)
  let start = Number(body.start_ms), end = Number(body.end_ms)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { start = clip.start_ms; end = clip.end_ms }
  start = Math.max(0, Math.round(start)); end = Math.round(end)
  if (end - start > MAX_CLIP_MS + 60_000) throw fail(`Clean sound works on clips up to ${MAX_CLIP_MS / 60_000} minutes. Trim the clip and press it again.`, 400)
  const strength = STRENGTHS.some(s => s.id === body.strength) ? body.strength as CleanStrength : 'normal', voice_only = body.voice_only === true
  const now = await cleanSoundView(clipId, clip.state)
  if (now.run?.status === 'queued' || now.run?.status === 'running') return now
  const run = { id: crypto.randomUUID(), status: 'queued', strength, voice_only, at: new Date().toISOString() }
  try {
    await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`clean_sound:${userId}`}))`
      const [{ n }] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM jobs WHERE type = 'clean_sound' AND status IN ('queued', 'processing') AND payload->>'user_id' = ${userId}`
      if (n >= AT_ONCE) throw fail(`${AT_ONCE} clips are being cleaned already. Try again when one is done.`, 429)
      // (only while the press before is still the one that was looked at: two presses at once queue one job)
      const took = await tx`
        UPDATE clips SET clean_sound = jsonb_build_object('run', ${tx.json(run)}::jsonb, 'sound', coalesce(clean_sound->'sound', 'null'::jsonb))
        WHERE id = ${clipId} AND clean_sound->'run'->>'id' IS NOT DISTINCT FROM ${clip.state?.run?.id ?? null} RETURNING id`
      if (took.length) await tx`INSERT INTO jobs (type, payload, status) VALUES ('clean_sound', ${tx.json({ clip_id: clipId, run_id: run.id, start_ms: start, end_ms: end, strength, voice_only, user_id: userId })}, 'queued')`
    })
  } catch (e) {
    if (missing(e)) throw fail(NOT_READY, 503)
    throw e
  }
  return getCleanSound(userId, clipId)
}

/** Undo (on: false: the clip plays its own sound again, untouched) and back */
export async function setCleanedSound(userId: string, clipId: string, on: boolean): Promise<CleanSoundView> {
  const clip = await ownClip(userId, clipId)
  if (!clip.state?.sound) throw fail('There is no cleaned sound on this clip.', 409)
  await sql`UPDATE clips SET clean_sound = jsonb_set(clean_sound, '{sound,on}', ${sql.json(on)}) WHERE id = ${clipId} AND clean_sound->'sound'->>'key' IS NOT NULL`
  return getCleanSound(userId, clipId)
}

/** Stop: the press is forgotten, so whatever the worker still does is not kept. What the clip played before stays */
export async function stopCleanSound(userId: string, clipId: string): Promise<CleanSoundView> {
  const clip = await ownClip(userId, clipId)
  const id = clip.state?.run?.id
  if (id) await sql.begin(async tx => {
    await tx`UPDATE clips SET clean_sound = jsonb_set(clean_sound, '{run}', 'null'::jsonb) WHERE id = ${clipId} AND clean_sound->'run'->>'id' = ${id} AND clean_sound->'run'->>'status' IN ('queued', 'running')`
    await tx`DELETE FROM jobs WHERE type = 'clean_sound' AND payload->>'run_id' = ${id} AND status = 'queued'`
  })
  return getCleanSound(userId, clipId)
}
