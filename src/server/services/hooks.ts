import { GetObjectCommand } from '@aws-sdk/client-s3'
import { noEmoji } from '@/lib/shared/noEmoji'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { r2, R2_BUCKET } from '@/lib/r2'
import sql from '@/lib/db'
import { clipWasRead, captionsState, CAPTIONS_FIRST_MESSAGE, NO_SPEECH_MESSAGE, type CaptionsState } from '@/lib/shared/hookCaptions'
import { isHookSoundFile, type HookSound } from '@/lib/shared/hookSounds'
import { creditsMode, HOOK_CREDITS, HOOK_REDO_CREDITS } from '@/lib/credits'
import { charge, ensureCreditsSchema, linkJob } from './credits'

// ── Hooks: a few seconds of the clip's best moment, put first (the hook plan, 6.5) ────────────────────
// "Make hook" queues the worker's make_hook job (chai-cut-backend jobs/make_hook.ts), which asks the hook
// engine on Modal for the best moment and saves it as a video of its own (role 'asset', hook_for_clip).
// The editor then puts that video first in the clip; nothing is changed in the clip by itself.
// Credits (user, 2026-12-09): 3 to make one, 1 for "Try another" or "Change style"; paid only when a hook is
// made (credits.ts sweep reads the row: "no hook" or a failure gives them back). A hook file stays until its
// clip is deleted (videos.ts uploadsOnlyUsedBy).
// Behind a switch: HOOKS=on (the editor shows nothing without it).

/** A link the editor plays a hook by (12 h, like stock clips) */
const signGet = (key: string) => getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 43200 })

export const hooksOn = (env: Record<string, string | undefined> = process.env) => (env.HOOKS ?? '').trim().toLowerCase() === 'on'

/** The looks a hook can be restyled to (the engine's moods: hook_judge.py MOODS) */
// (savage + mass: hook plan phase 4, 13 Dec; the engine's hook_judge.py MOODS has them)
// (prank, reaction, challenge, banter: 19 Dec, hook Track A4; rescue-only moods, their looks are hook_style.py's)
export const HOOK_MOODS = ['heated', 'shocking', 'emotional', 'funny', 'advice', 'story', 'inspiring', 'suspense', 'hot_take',
  'savage', 'mass', 'prank', 'reaction', 'challenge', 'banter'] as const
export type HookMood = typeof HOOK_MOODS[number]

/** The engine refuses a clip shorter than this (hookJob.ts HOOK_MIN_CLIP_MS on the worker) */
export const HOOK_MIN_CLIP_MS = 15_000

export interface ClipHook {
  id: string
  kind: 'make' | 'another' | 'restyle'
  status: 'queued' | 'running' | 'ready' | 'none' | 'failed'
  progress: number
  user_message: string | null
  mood: string | null
  style: string | null
  /** The finished hook: a video of its own (null until ready; its first look) */
  hook_video_id: string | null
  /** Its length, and a link the editor plays it by */
  duration_ms: number | null
  url: string | null
  /** How the editor joins it to the clip (the engine's handover: an editor transition) */
  transition: { kind: string; ms: number } | null
  /** How many other hooks the engine found ("Try another" is offered while one is left) */
  choices_left: number
  /** The moods the engine found a moment for in this clip ("Change style" offers only these) */
  moods: string[]
  /** Its moment is of its own mood (false: a hook from before 2026-12-09 that put another mood's moment in this look) */
  fits: boolean
  /** The looks this moment was made in, best first: the user picks one (one, the hook itself, for older hooks) */
  looks: HookLook[]
  /** Its moment is no longer inside the clip (the clip was trimmed after it was made): remaking it is free */
  stale: boolean
  /** The hook's title (14 Dec): put over the hook as an editable text when it goes in the clip. Null: none written */
  title: HookTitle | null
  created_at: Date
}

/** A hook's title (clip_hooks.title, written by the worker from the engine's checked title) */
export interface HookTitle { text: string; roman: string | null }

/**
 * clip_hooks.title → a title to show, or null. Never an emoji (user, 14 Dec: "dont add the emojis anywhere"): the
 * engine and the worker strip them already, and this strips any left. A joiner inside Indian words is kept.
 */
export function hookTitleOf(v: unknown): HookTitle | null {
  const o = v as { text?: unknown; roman?: unknown } | null
  if (!o || typeof o.text !== 'string') return null
  const text = noEmoji(o.text)
  if (!text) return null
  return { text, roman: typeof o.roman === 'string' ? noEmoji(o.roman) || null : null }
}

/** One look of a hook: a video of its own */
export interface HookLook {
  look: string
  video_id: string
  duration_ms: number | null
  url: string
  transition: { kind: string; ms: number } | null
  /** (spec 013) its sound effects as separate files, each with a playable link: the editor puts them on the timeline.
   *  Absent: the effects are inside the video (a hook made before 23 Dec, or effects off) */
  sounds?: Array<HookSound & { url: string }>
}

/** clip_hooks.looks[i].sounds → the effects with links; only this user's hook effect files */
async function lookSounds(v: unknown, userId: string): Promise<Array<HookSound & { url: string }> | undefined> {
  if (!Array.isArray(v) || !v.length) return undefined
  const ok = v.filter((s): s is HookSound => !!s && typeof s === 'object' && Number.isInteger(s.slot) && typeof s.name === 'string'
    && typeof s.at_ms === 'number' && typeof s.ms === 'number' && s.ms > 0 && typeof s.storage_path === 'string'
    && isHookSoundFile(s.storage_path, userId))
  if (ok.length !== v.length) return undefined // (one unreadable: the list isn't trusted; the hook plays without effects)
  return Promise.all(ok.map(async s => ({ slot: s.slot, name: s.name, at_ms: s.at_ms, ms: s.ms, storage_path: s.storage_path,
    lufs: typeof s.lufs === 'number' ? s.lufs : null, url: await signGet(s.storage_path) })))
}

/** The moods there is a moment for: this hook's own moment and the other moments the engine found */
/** The hook's moment (plan.plan.pieces, source seconds) isn't inside the clip's range any more */
export function hookOutOfClip(plan: unknown, startMs: number, endMs: number): boolean {
  const pieces = (plan as { plan?: { pieces?: unknown } } | null)?.plan?.pieces
  if (!Array.isArray(pieces) || !pieces.length) return false
  const lo = startMs / 1000 - 0.05, hi = endMs / 1000 + 0.05 // (a frame of slack)
  return pieces.some(p => !Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number' || p[0] < lo || p[1] > hi)
}

export function foundMoods(plan: unknown, choices: unknown): string[] {
  const moodOf = (p: unknown) => (p && typeof p === 'object' ? (p as { mood?: unknown }).mood : null)
  const all = [moodOf(plan), ...(Array.isArray(choices) ? choices.map(moodOf) : [])]
  return [...new Set(all.filter((m): m is string => typeof m === 'string' && (HOOK_MOODS as readonly string[]).includes(m)))]
}

/**
 * The moment "Change style" uses for a mood (user, 2026-12-09: Heated gave the Funny moment again):
 * a moment the engine found for that mood, never another mood's moment in a new look. This hook's own
 * moment when it is of that mood, else the first other one of it; null when the clip has none.
 */
export function momentForMood(plan: unknown, choices: unknown, mood: string): { plan: unknown; index: number | null } | null {
  const moodOf = (p: unknown) => (p && typeof p === 'object' ? (p as { mood?: unknown }).mood : null)
  if (moodOf(plan) === mood) return { plan, index: null }
  const list = Array.isArray(choices) ? choices : []
  const i = list.findIndex(c => moodOf(c) === mood)
  return i >= 0 ? { plan: list[i], index: i } : null
}

export interface HooksState {
  enabled: boolean
  /** The newest first */
  hooks: ClipHook[]
  prices: { make: number; redo: number }
  /** (spec 012) Whether Make hook can start: 'none' = captions needed first, 'no_speech' = read, nothing said */
  captions?: CaptionsState
}

function notReady(err: unknown): never {
  const code = (err as { code?: string })?.code
  // No clip_hooks table yet (42P01), or the jobs table doesn't allow make_hook yet (23514): the worker adds them
  if (code === '42P01' || code === '23514' || code === '42703') {
    throw Object.assign(new Error('Hooks need the latest worker. They start working once the backend is updated.'), { status: 503, expose: true })
  }
  throw err
}

async function ownClip(userId: string, clipId: string) {
  const [clip] = await sql<{ id: string; user_id: string; video_id: string; start_ms: number; end_ms: number; title: string | null }[]>`
    SELECT c.id, v.user_id, c.video_id, c.start_ms, c.end_ms, c.title FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
  if (!clip) throw Object.assign(new Error('Clip not found'), { status: 404 })
  if (clip.user_id !== userId) throw Object.assign(new Error('Forbidden'), { status: 403 })
  return clip
}

/**
 * (22 Dec, user) Captions first: a hook is picked from what is said, so a clip with no caption words in it gets none
 * (the editor locks Make hook too). Before, one started before the words existed read nothing and said "no speech".
 * (23 Dec, spec 012) A word counts when it STARTS inside the clip (the editor's rule, ../../lib/shared/hookCaptions).
 * With none, 'no_speech' when the clip was already read (the whole video, or a finished captions job covering the
 * whole clip): getting captions again would only charge for the same nothing; else 'none' (captions needed first).
 */
async function clipCaptions(clip: { video_id: string; start_ms: number; end_ms: number }): Promise<CaptionsState> {
  const [row] = await sql<{ has_words: boolean; whole: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM transcript_words tw JOIN transcripts t ON t.id = tw.transcript_id
      WHERE t.video_id = ${clip.video_id} AND tw.start_ms >= ${clip.start_ms} AND tw.start_ms < ${clip.end_ms}
    ) AS has_words,
    EXISTS (SELECT 1 FROM transcripts WHERE video_id = ${clip.video_id} AND whole_video = true) AS whole`
  if (row?.has_words) return 'ok'
  const jobs = row?.whole ? [] : await sql<{ start: string | null; end: string | null }[]>`
    SELECT payload->>'clip_start_ms' AS start, payload->>'clip_end_ms' AS end FROM jobs
    WHERE type = 'transcribe' AND status = 'done' AND payload->>'video_id' = ${clip.video_id}`
  const read = clipWasRead({
    whole: !!row?.whole,
    jobs: jobs.map(j => ({ start: j.start == null ? null : Number(j.start), end: j.end == null ? null : Number(j.end) })),
    start: clip.start_ms, end: clip.end_ms,
  })
  return captionsState({ hasWords: false, read })
}

function needOn() {
  if (!hooksOn()) throw Object.assign(new Error('Hooks are not switched on yet.'), { status: 404, expose: true })
}

/** The clip's hooks, newest first */
export async function getHooks(userId: string, clipId: string): Promise<HooksState> {
  const prices = { make: HOOK_CREDITS, redo: HOOK_REDO_CREDITS }
  if (!hooksOn()) return { enabled: false, hooks: [], prices }
  const clip = await ownClip(userId, clipId)
  try {
    // (no credits sweep here: the editor page and /api/credits do it, and the panel asks for the balance when a
    // hook finishes. Here it cost 1.5-15 s on every open, and the hook at the start stayed black meanwhile)
    const rows = await sql<Array<Omit<ClipHook, 'url' | 'choices_left' | 'moods' | 'fits' | 'looks' | 'stale' | 'title'> & { storage_path: string | null; plan: unknown; choices: unknown[] | null; choice_index: number; looks: unknown; title: unknown }>>`
      SELECT h.id, h.kind, h.status, h.progress, h.user_message, h.mood, h.style, h.hook_video_id, h.transition, h.plan, h.choices,
        h.choice_index, h.created_at, v.storage_path, v.duration_ms,
        to_jsonb(h)->'looks' AS looks,  -- (read so: a worker that hasn't added the column yet leaves it out)
        to_jsonb(h)->'title' AS title   -- (the same: clip_hooks.title, 14 Dec)
      FROM clip_hooks h LEFT JOIN videos v ON v.id = h.hook_video_id
      WHERE h.clip_id = ${clipId} ORDER BY h.created_at DESC LIMIT 20`
    // The looks' own files (the first is the hook's: already joined above)
    const lookIds = rows.flatMap(r => (r.status === 'ready' && Array.isArray(r.looks) ? r.looks : [])
      .map(l => (l as { video_id?: unknown })?.video_id).filter((id): id is string => typeof id === 'string'))
    const paths = new Map(lookIds.length
      ? (await sql<{ id: string; storage_path: string | null }[]>`SELECT id, storage_path FROM videos WHERE id = ANY(${lookIds})`).map(v => [v.id, v.storage_path])
      : [])
    const hooks = await Promise.all(rows.map(async ({ storage_path, plan, choices, choice_index, looks, title, ...r }) => {
      const url = storage_path && r.status === 'ready' ? await signGet(storage_path) : null
      const own: HookLook[] = url && r.hook_video_id
        ? [{ look: r.style ?? r.mood ?? 'hook', video_id: r.hook_video_id, duration_ms: r.duration_ms, url, transition: r.transition }]
        : []
      const listed = r.status === 'ready' && Array.isArray(looks)
        ? (await Promise.all((looks as Array<Partial<HookLook> & { sounds?: unknown }>).map(async (l): Promise<HookLook | null> => {
          if (!l?.video_id) return null
          const sounds = await lookSounds(l.sounds, userId)
          if (l.video_id === r.hook_video_id) return own[0] ? { ...own[0], ...(sounds ? { sounds } : {}) } : null
          const p = paths.get(l.video_id)
          return p ? { look: String(l.look ?? 'hook'), video_id: l.video_id, duration_ms: l.duration_ms ?? null, url: await signGet(p), transition: l.transition ?? null,
            ...(sounds ? { sounds } : {}) } : null
        }))).filter((l): l is HookLook => !!l)
        : []
      return hookRow(r, url, plan, choices, choice_index, listed.length ? listed : own, hookOutOfClip(plan, clip.start_ms, clip.end_ms),
        r.status === 'ready' ? hookTitleOf(title) : null)
    }))
    return { enabled: true, hooks, prices, captions: await clipCaptions(clip) }
  } catch (e) {
    return notReady(e)
  }
}

function hookRow(r: Omit<ClipHook, 'url' | 'choices_left' | 'moods' | 'fits' | 'looks' | 'stale' | 'title'>, url: string | null, plan: unknown, choices: unknown[] | null,
  choice_index: number, looks: HookLook[], stale: boolean, title: HookTitle | null = null): ClipHook {
  return {
    ...r,
    title,
    url,
    looks,
    choices_left: Math.max(0, (Array.isArray(choices) ? choices.length : 0) - (r.kind === 'make' ? 0 : choice_index + 1)),
    moods: foundMoods(plan, choices),
    fits: !!r.mood && (plan as { mood?: unknown } | null)?.mood === r.mood,
    stale,
  }
}

/** Asks first when it costs credits (402 hook_cost), like Subjects */
function askToPay(price: number, pay: unknown, what: string) {
  if (price > 0 && creditsMode() === 'on' && pay !== true) {
    throw Object.assign(new Error(`${what} costs ${price} credit${price === 1 ? '' : 's'}. You only pay if a hook is made.`),
      { status: 402, expose: true, code: 'hook_cost', credits: price })
  }
}

/** The hook being made for this clip, when there is one (a second tap gets it and pays nothing) */
async function making(clipId: string) {
  const [row] = await sql<{ id: string }[]>`SELECT id FROM clip_hooks WHERE clip_id = ${clipId} AND status IN ('queued', 'running') LIMIT 1`
  return row ?? null
}

interface NewHook {
  kind: 'make' | 'another' | 'restyle'
  price: number
  /** false: the sound effects switched off (clip_hooks.sfx_off) */
  sfx?: boolean
  parentId?: string
  plan?: unknown
  mood?: string
  events?: unknown
  choices?: unknown
  choiceIndex?: number
}

/** The row, its credits and its job together: a hook that can't be paid for queues nothing */
/** clip_hooks.sfx_off (the sound effects switch, 10 Dec): true = switched off; anything else plays them. Not the old
 *  `sfx` column (NOT NULL DEFAULT false, never used: an older site's rows would read as "off"). The worker adds it
 *  at start-up too; added here as well, once, so a site newer than the worker never fails its insert */
let sfxColumn: Promise<unknown> | null = null
const ensureSfxColumn = () => (sfxColumn ??= sql`ALTER TABLE clip_hooks ADD COLUMN IF NOT EXISTS sfx_off boolean NOT NULL DEFAULT false`.catch(e => { sfxColumn = null; throw e }))

async function queueHook(userId: string, clipId: string, h: NewHook): Promise<void> {
  const mode = creditsMode()
  await ensureSfxColumn()
  if (mode !== 'off') await ensureCreditsSchema()
  await sql.begin(async tx => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO clip_hooks (clip_id, user_id, kind, parent_id, plan, mood, events, choices, choice_index, sfx_off)
      VALUES (${clipId}, ${userId}, ${h.kind}, ${h.parentId ?? null}, ${h.plan == null ? null : tx.json(h.plan as never)}, ${h.mood ?? null},
        ${h.events == null ? null : tx.json(h.events as never)}, ${h.choices == null ? null : tx.json(h.choices as never)}, ${h.choiceIndex ?? 0},
        ${h.sfx === false})
      RETURNING id`
    const hold = mode !== 'off' && h.price > 0
      ? await charge(userId, { amount: h.price, refType: 'hook', refId: clipId, note: h.kind === 'make' ? 'Made a hook' : h.kind === 'another' ? 'Tried another hook' : 'Changed the hook style' }, tx)
      : null
    const [job] = await tx<{ id: string }[]>`
      INSERT INTO jobs (type, payload, status) VALUES ('make_hook', ${tx.json({ clip_hook_id: row.id, clip_id: clipId, user_id: userId } as never)}, 'queued') RETURNING id`
    if (hold) await linkJob(hold.id, job.id, tx)
    await tx`UPDATE clip_hooks SET hold_id = ${hold?.id ?? null}, job_id = ${job.id} WHERE id = ${row.id}`
  })
}

/** "Make hook": the engine looks for the clip's best moment (3 credits, paid only when one is made) */
export async function makeHook(userId: string, clipId: string, body: { pay?: unknown; sfx?: unknown }): Promise<HooksState> {
  needOn()
  const clip = await ownClip(userId, clipId)
  if (clip.end_ms - clip.start_ms < HOOK_MIN_CLIP_MS) {
    throw Object.assign(new Error('This clip is too short for a hook. It needs to be at least 15 seconds long.'), { status: 400, expose: true })
  }
  const captions = await clipCaptions(clip)
  if (captions !== 'ok') {
    throw Object.assign(new Error(captions === 'no_speech' ? NO_SPEECH_MESSAGE : CAPTIONS_FIRST_MESSAGE), { status: 409, expose: true })
  }
  try {
    if (!(await making(clipId))) {
      // The clip was trimmed so its hook's moment fell out: the new one is free
      const [newest] = await sql<{ plan: unknown }[]>`
        SELECT plan FROM clip_hooks WHERE clip_id = ${clipId} AND status = 'ready' ORDER BY created_at DESC LIMIT 1`
      const price = newest && hookOutOfClip(newest.plan, clip.start_ms, clip.end_ms) ? 0 : HOOK_CREDITS
      askToPay(price, body.pay, 'Making a hook')
      await queueHook(userId, clipId, { kind: 'make', price, sfx: body.sfx !== false })
    }
  } catch (e) {
    if ((e as { code?: string })?.code === '23505') return getHooks(userId, clipId) // (two taps at once: the one being made)
    if ((e as { status?: number })?.status) throw e
    return notReady(e)
  }
  return getHooks(userId, clipId)
}

/** The newest hook of this clip that was made (what "Try another" and "Change style" start from) */
async function lastMade(clipId: string) {
  const [row] = await sql<{ id: string; kind: string; parent_id: string | null; plan: unknown; mood: string | null; events: unknown; choices: unknown[] | null; choice_index: number }[]>`
    SELECT id, kind, parent_id, plan, mood, events, choices, choice_index FROM clip_hooks
    WHERE clip_id = ${clipId} AND status = 'ready' ORDER BY created_at DESC LIMIT 1`
  return row ?? null
}

/** "Try another": the next of the other moments the engine found (1 credit) */
export async function anotherHook(userId: string, clipId: string, body: { pay?: unknown; sfx?: unknown }): Promise<HooksState> {
  needOn()
  await ownClip(userId, clipId)
  try {
    if (await making(clipId)) return getHooks(userId, clipId)
    const last = await lastMade(clipId)
    if (!last) throw Object.assign(new Error('Make a hook first.'), { status: 400, expose: true })
    // The choices travel with each hook made from them; the next is the one after this hook's own
    const choices = Array.isArray(last.choices) ? last.choices : []
    const next = last.kind === 'make' ? 0 : last.choice_index + 1
    const pick = choices[next] as { plan?: unknown; mood?: string } | undefined
    if (!pick) throw Object.assign(new Error('There are no other strong moments in this clip.'), { status: 409, expose: true })
    askToPay(HOOK_REDO_CREDITS, body.pay, 'Trying another hook')
    await queueHook(userId, clipId, {
      kind: 'another', price: HOOK_REDO_CREDITS, parentId: last.id, plan: pick, mood: pick.mood ?? last.mood ?? 'story',
      events: last.events, choices, choiceIndex: next, sfx: body.sfx !== false,
    })
  } catch (e) {
    if ((e as { code?: string })?.code === '23505') return getHooks(userId, clipId)
    if ((e as { status?: number })?.status) throw e
    return notReady(e)
  }
  return getHooks(userId, clipId)
}

/**
 * "Change style": the clip's moment of that mood, in that mood's look (1 credit). A mood the engine found
 * no moment for is refused before anything is charged: a funny moment in a heated look is no heated hook.
 */
export async function restyleHook(userId: string, clipId: string, body: { mood?: unknown; pay?: unknown; sfx?: unknown }): Promise<HooksState> {
  needOn()
  await ownClip(userId, clipId)
  const mood = String(body.mood ?? '')
  if (!(HOOK_MOODS as readonly string[]).includes(mood)) throw Object.assign(new Error('Pick a style.'), { status: 400, expose: true })
  try {
    if (await making(clipId)) return getHooks(userId, clipId)
    const last = await lastMade(clipId)
    if (!last?.plan) throw Object.assign(new Error('Make a hook first.'), { status: 400, expose: true })
    if (last.mood === mood) throw Object.assign(new Error('The hook already has this style.'), { status: 409, expose: true })
    const moment = momentForMood(last.plan, last.choices, mood)
    if (!moment) {
      throw Object.assign(new Error(`This clip has no ${mood} moment, so there is no ${mood} hook to make. No credits were used.`), { status: 409, expose: true })
    }
    askToPay(HOOK_REDO_CREDITS, body.pay, 'Changing the hook style')
    await queueHook(userId, clipId, {
      kind: 'restyle', price: HOOK_REDO_CREDITS, parentId: last.id, plan: moment.plan, mood,
      events: last.events, choices: last.choices, sfx: body.sfx !== false,
      // (another moment taken: "Try another" goes on after it)
      choiceIndex: moment.index ?? (last.kind === 'make' ? -1 : last.choice_index),
    })
  } catch (e) {
    if ((e as { code?: string })?.code === '23505') return getHooks(userId, clipId)
    if ((e as { status?: number })?.status) throw e
    return notReady(e)
  }
  return getHooks(userId, clipId)
}
