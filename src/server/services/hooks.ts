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
/** The shortest clip a hook is offered on: none with the new hook (HOOK_BURST=on here, HOOK_FEATURES=burst on the worker) */
export const hookMinMs = (env: Record<string, string | undefined> = process.env) => (burstOn(env) ? 0 : HOOK_MIN_CLIP_MS)

/** The new hook is on (HOOK_BURST=on; the worker's HOOK_FEATURES=burst) */
export const burstOn = (env: Record<string, string | undefined> = process.env) => (env.HOOK_BURST ?? '').trim().toLowerCase() === 'on'

/** The question "few exciting moments": the worker made nothing and says so in the row's error (hook/burst/compose.py) */
export const isQuestion = (status: string, error: string | null | undefined) => status === 'none' && !!error?.startsWith('question:')

const burstPart = (plan: unknown) => (plan as { plan?: { burst?: { type?: unknown; look?: unknown; cut_ms?: unknown; at_ms?: unknown; first_words?: unknown } } } | null)?.plan?.burst

/** After "Make it anyway" nothing at all could be made (the worker's error is not the question): asking again for the same clip gives the same */
export const isNothing = (status: string, error: string | null | undefined) => status === 'none' && !!error?.startsWith('nothing:')

/** The clip a "Make it anyway" was asked for, kept on its row: changed since, it may be asked for again */
const shapeOf = (clip: ClipNow) => JSON.stringify([clip.start_ms, clip.end_ms, Array.isArray(clip.trim_ranges) ? clip.trim_ranges : []])

/** "Start later": how much of the clip's start to trim (ms, as the clip plays) and the words it then starts on; null for any other hook */
export function startLater(plan: unknown, clip?: ClipNow): { cut_ms: number; first_words: string; done: boolean } | null {
  const b = burstPart(plan)
  if (b?.type !== 'start_later' || typeof b.cut_ms !== 'number' || !(b.cut_ms > 0)) return null
  const first_words = typeof b.first_words === 'string' ? b.first_words : ''
  // What is still to come off, from the clip as it is now: pressed once, there is nothing left to press (the place is in the video's own time)
  if (!clip || typeof b.at_ms !== 'number') return { cut_ms: Math.round(b.cut_ms), first_words, done: false }
  const at = b.at_ms, cut = trimsOf(clip).reduce((n, [a, z]) => n + Math.max(0, Math.min(z, at) - Math.max(a, clip.start_ms)), 0)
  const left = Math.round(at - clip.start_ms - cut)
  return { cut_ms: Math.max(0, left), first_words, done: left < 300 }
}

/** The looks a burst can be made in when the user asks (hook/burst/render.py LOOKS); '' = as first made */
export const BURST_LOOKS = ['pop', 'soft', 'film'] as const

/** What the hook says about a real person that could hurt or mislead (hook/burst: plan.plan.burst.risks): shown before it is kept */
export function hookRisks(plan: unknown): string[] {
  const r = (plan as { plan?: { burst?: { risks?: unknown } } } | null)?.plan?.burst?.risks
  return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string' && !!x.trim()).map(x => x.trim().slice(0, 200)) : []
}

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
  /** What it says about a real person that the user should check before keeping it; [] when nothing */
  risks: string[]
  /** Nothing was made or charged: the clip has few exciting moments, and the user is asked whether to make one anyway */
  asks: boolean
  /** This hook adds nothing: the clip should start later (null: an ordinary hook) */
  start_later: { cut_ms: number; first_words: string; done: boolean } | null
  /** The looks a burst can still be made in, one at a time ([]: today's hook, which has its looks already) */
  more_looks: string[]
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

/** The clip as it is now */
export interface ClipNow { start_ms: number; end_ms: number; trim_ranges: unknown }

/** The parts the user removed, [from, to] in the video's own ms */
const trimsOf = (clip: ClipNow) => (Array.isArray(clip.trim_ranges) ? clip.trim_ranges : []).filter((t): t is [number, number] => Array.isArray(t) && t.length === 2 && t.every(x => typeof x === 'number'))

/** Can this stored burst still be made for the clip as it is now? No piece in a part the user removed (1 ms either way is
 *  touching), and a burst's opening of the length a clip this long gets (the worker checks both again: lib/hookTrims.ts) */
export function stillFits(choice: unknown, clip: ClipNow): boolean {
  const cut = trimsOf(clip)
  const plan = (choice as { plan?: { pieces?: unknown; length?: unknown; burst?: { hand_over?: unknown } } } | null)?.plan
  if (!plan?.burst) return true          // (today's hook: as it always was)
  if (Array.isArray(plan.pieces) && plan.pieces.some(p => cut.some(([a, b]) => p[0] * 1000 < b - 1 && p[1] * 1000 > a + 1))) return false
  if (typeof plan.length !== 'number' || !plan.length) return true
  const played = clip.end_ms - clip.start_ms - cut.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, clip.end_ms) - Math.max(a, clip.start_ms)), 0)
  const [lo, hi] = played < 30_000 ? [1.4, 3.5] : [2, 5.5], opening = plan.length + (Number(plan.burst.hand_over) || 0)
  return opening >= lo - 0.05 && opening <= hi + 0.05
}

/** The next of a hook's other moments that still fits the clip, from `from` on. -1: none left */
export function nextChoice(choices: unknown[], from: number, clip: ClipNow): number {
  return choices.findIndex((c, i) => i >= from && !!c && stillFits(c, clip))   // (null: tried, and it did not come out well)
}

export function foundMoods(plan: unknown, choices: unknown): string[] {
  const moodOf = (p: unknown) => (p && typeof p === 'object' ? (p as { mood?: unknown }).mood : null)
  const all = [moodOf(plan), ...(Array.isArray(choices) ? choices.map(moodOf) : [])]
  return [...new Set(all.filter((m): m is string => typeof m === 'string' && (HOOK_MOODS as readonly string[]).includes(m)))]
}

/**
 * The moment "Change style" uses for a mood (user, 2026-12-09: Heated gave the Funny moment again):
 * a moment the engine found for that mood, never another mood's moment in a new look. This hook's own
 * moment when it is of that mood, else the first other one of it that still fits the clip; null when the clip has none.
 */
export function momentForMood(plan: unknown, choices: unknown, mood: string, clip: ClipNow): { plan: unknown; index: number | null } | null {
  const moodOf = (p: unknown) => (p && typeof p === 'object' ? (p as { mood?: unknown }).mood : null)
  if (moodOf(plan) === mood && stillFits(plan, clip)) return { plan, index: null }
  const list = Array.isArray(choices) ? choices : []
  const i = list.findIndex(c => moodOf(c) === mood && stillFits(c, clip))
  return i >= 0 ? { plan: list[i], index: i } : null
}

export interface HooksState {
  enabled: boolean
  /** The newest first */
  hooks: ClipHook[]
  prices: { make: number; redo: number }
  /** (spec 012) Whether Make hook can start: 'none' = captions needed first, 'no_speech' = read, nothing said */
  captions?: CaptionsState
  /** The shortest clip a hook is offered on (ms) */
  min_ms?: number
  /** A clip where nobody speaks gets a hook too (the new hook) */
  silent_ok?: boolean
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
  const [clip] = await sql<{ id: string; user_id: string; video_id: string; start_ms: number; end_ms: number; title: string | null; trim_ranges: unknown }[]>`
    SELECT c.id, v.user_id, c.video_id, c.start_ms, c.end_ms, c.title, c.trim_ranges FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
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
    const rows = await sql<Array<Omit<ClipHook, 'url' | 'choices_left' | 'moods' | 'fits' | 'looks' | 'stale' | 'risks' | 'asks' | 'start_later' | 'more_looks' | 'title'> & { storage_path: string | null; plan: unknown; choices: unknown[] | null; choice_index: number; looks: unknown; title: unknown; error: string | null }>>`
      SELECT h.id, h.kind, h.status, h.progress, h.user_message, h.mood, h.style, h.hook_video_id, h.transition, h.plan, h.choices,
        h.choice_index, h.created_at, h.error, v.storage_path, v.duration_ms,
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
    const hooks = await Promise.all(rows.map(async ({ storage_path, plan, choices, choice_index, looks, title, error, ...r }) => {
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
        r.status === 'ready' ? hookTitleOf(title) : null, isQuestion(r.status, error), clip)
    }))
    return { enabled: true, hooks, prices, captions: await clipCaptions(clip), min_ms: hookMinMs(), silent_ok: burstOn() }
  } catch (e) {
    return notReady(e)
  }
}

function hookRow(r: Omit<ClipHook, 'url' | 'choices_left' | 'moods' | 'fits' | 'looks' | 'stale' | 'risks' | 'asks' | 'start_later' | 'more_looks' | 'title'>, url: string | null, plan: unknown, choices: unknown[] | null,
  choice_index: number, looks: HookLook[], stale: boolean, title: HookTitle | null = null, asks = false, clip?: ClipNow): ClipHook {
  return {
    ...r,
    title,
    url,
    looks,
    choices_left: Math.max(0, (Array.isArray(choices) ? choices.length : 0) - (r.kind === 'make' ? 0 : choice_index + 1)),
    moods: foundMoods(plan, choices),
    fits: !!r.mood && (plan as { mood?: unknown } | null)?.mood === r.mood,
    stale,
    risks: hookRisks(plan),
    asks,
    start_later: r.status === 'ready' ? startLater(plan, clip) : null,
    more_looks: r.status === 'ready' && url && burstPart(plan) ? BURST_LOOKS.filter(l => l !== burstPart(plan)!.look) : [],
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
  await (await import('./spendLimits')).checkBeforePaidJob(userId, 'make_hook')   // (spec 015: SPEND_LIMITS / SPEND_GUARD; off = nothing)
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
export async function makeHook(userId: string, clipId: string, body: { pay?: unknown; sfx?: unknown; anyway?: unknown }): Promise<HooksState> {
  needOn()
  const clip = await ownClip(userId, clipId)
  if (clip.end_ms - clip.start_ms < hookMinMs()) {
    throw Object.assign(new Error('This clip is too short for a hook. It needs to be at least 15 seconds long.'), { status: 400, expose: true })
  }
  const captions = await clipCaptions(clip)
  // (the new hook makes one from the picture when nobody speaks)
  if (captions !== 'ok' && !(captions === 'no_speech' && burstOn())) {
    throw Object.assign(new Error(captions === 'no_speech' ? NO_SPEECH_MESSAGE : CAPTIONS_FIRST_MESSAGE), { status: 409, expose: true })
  }
  try {
    if (!(await making(clipId))) {
      // The clip was trimmed so its hook's moment fell out: the new one is free
      // "Make it anyway": only as the answer to the question or to "start it later", for this clip as it is now
      const [last] = await sql<{ status: string; error: string | null; plan: unknown }[]>`
        SELECT status, error, plan FROM clip_hooks WHERE clip_id = ${clipId} ORDER BY created_at DESC LIMIT 1`
      const anyway = body.anyway === true && !!last && (isQuestion(last.status, last.error) || last.status === 'ready' && !!startLater(last.plan))
      // (an old tab still showing a question that was answered: what was made since is the answer; nothing is made or charged again)
      if (body.anyway === true && !anyway) return getHooks(userId, clipId)
      // (nothing could be made from this very clip, even when told to: said once, not asked for again)
      if (last && isNothing(last.status, last.error) && (last.plan as { shape?: unknown } | null)?.shape === shapeOf(clip)) return getHooks(userId, clipId)
      const [newest] = await sql<{ plan: unknown }[]>`
        SELECT plan FROM clip_hooks WHERE clip_id = ${clipId} AND status = 'ready' ORDER BY created_at DESC LIMIT 1`
      const price = newest && hookOutOfClip(newest.plan, clip.start_ms, clip.end_ms) ? 0 : HOOK_CREDITS
      askToPay(price, body.pay, 'Making a hook')
      await queueHook(userId, clipId, { kind: 'make', price, sfx: body.sfx !== false, ...(anyway ? { plan: { anyway: true, shape: shapeOf(clip) } } : {}) })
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
  const clip = await ownClip(userId, clipId)
  try {
    if (await making(clipId)) return getHooks(userId, clipId)
    const last = await lastMade(clipId)
    if (!last) throw Object.assign(new Error('Make a hook first.'), { status: 400, expose: true })
    // The choices travel with each hook made from them; the next is the one after this hook's own
    const choices = Array.isArray(last.choices) ? last.choices : []
    const next = nextChoice(choices, last.kind === 'make' ? 0 : last.choice_index + 1, clip)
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
export async function restyleHook(userId: string, clipId: string, body: { mood?: unknown; look?: unknown; pay?: unknown; sfx?: unknown }): Promise<HooksState> {
  needOn()
  const clip = await ownClip(userId, clipId)
  // Another look of a burst: the same pieces and words in another grade
  if (body.look !== undefined) {
    const look = String(body.look)
    if (!(BURST_LOOKS as readonly string[]).includes(look)) throw Object.assign(new Error('Pick a look.'), { status: 400, expose: true })
    try {
      if (await making(clipId)) return getHooks(userId, clipId)
      const last = await lastMade(clipId), b = burstPart(last?.plan)
      if (!last || !b || b.type === 'start_later') throw Object.assign(new Error('Make a hook first.'), { status: 400, expose: true })
      if (!stillFits(last.plan, clip)) throw Object.assign(new Error('Your clip has changed since this hook was made. Make a new hook.'), { status: 409, expose: true })
      if (b.look === look) throw Object.assign(new Error('The hook already has this look.'), { status: 409, expose: true })
      askToPay(HOOK_REDO_CREDITS, body.pay, 'Making another look')
      const hook = last.plan as { plan: { burst: object } }
      await queueHook(userId, clipId, {
        kind: 'restyle', price: HOOK_REDO_CREDITS, parentId: last.id, plan: { ...hook, plan: { ...hook.plan, burst: { ...hook.plan.burst, look } } }, mood: last.mood ?? 'story',
        events: last.events, choices: last.choices, choiceIndex: last.kind === 'make' ? -1 : last.choice_index, sfx: body.sfx !== false,
      })
    } catch (e) {
      if ((e as { code?: string })?.code === '23505') return getHooks(userId, clipId)
      if ((e as { status?: number })?.status) throw e
      return notReady(e)
    }
    return getHooks(userId, clipId)
  }
  const mood = String(body.mood ?? '')
  if (!(HOOK_MOODS as readonly string[]).includes(mood)) throw Object.assign(new Error('Pick a style.'), { status: 400, expose: true })
  try {
    if (await making(clipId)) return getHooks(userId, clipId)
    const last = await lastMade(clipId)
    if (!last?.plan) throw Object.assign(new Error('Make a hook first.'), { status: 400, expose: true })
    if (last.mood === mood) throw Object.assign(new Error('The hook already has this style.'), { status: 409, expose: true })
    const moment = momentForMood(last.plan, last.choices, mood, clip)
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
