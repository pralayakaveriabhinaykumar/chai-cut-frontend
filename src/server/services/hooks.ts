import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { r2, R2_BUCKET } from '@/lib/r2'
import sql from '@/lib/db'
import { creditsMode, HOOK_CREDITS, HOOK_REDO_CREDITS } from '@/lib/credits'
import { charge, ensureCreditsSchema, linkJob, sweep } from './credits'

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
export const HOOK_MOODS = ['heated', 'shocking', 'emotional', 'funny', 'advice', 'story'] as const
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
  /** The finished hook: a video of its own (null until ready) */
  hook_video_id: string | null
  /** Its length, and a link the editor plays it by */
  duration_ms: number | null
  url: string | null
  /** How the editor joins it to the clip (the engine's handover: an editor transition) */
  transition: { kind: string; ms: number } | null
  /** How many other hooks the engine found ("Try another" is offered while one is left) */
  choices_left: number
  created_at: Date
}

export interface HooksState {
  enabled: boolean
  /** The newest first */
  hooks: ClipHook[]
  prices: { make: number; redo: number }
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
  const [clip] = await sql<{ id: string; user_id: string; start_ms: number; end_ms: number; title: string | null }[]>`
    SELECT c.id, v.user_id, c.start_ms, c.end_ms, c.title FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
  if (!clip) throw Object.assign(new Error('Clip not found'), { status: 404 })
  if (clip.user_id !== userId) throw Object.assign(new Error('Forbidden'), { status: 403 })
  return clip
}

function needOn() {
  if (!hooksOn()) throw Object.assign(new Error('Hooks are not switched on yet.'), { status: 404, expose: true })
}

/** The clip's hooks, newest first */
export async function getHooks(userId: string, clipId: string): Promise<HooksState> {
  const prices = { make: HOOK_CREDITS, redo: HOOK_REDO_CREDITS }
  if (!hooksOn()) return { enabled: false, hooks: [], prices }
  await ownClip(userId, clipId)
  try {
    if (creditsMode() !== 'off') await sweep(userId)
    const rows = await sql<Array<Omit<ClipHook, 'url' | 'choices_left'> & { storage_path: string | null; choices: unknown[] | null; choice_index: number }>>`
      SELECT h.id, h.kind, h.status, h.progress, h.user_message, h.mood, h.style, h.hook_video_id, h.transition, h.choices,
        h.choice_index, h.created_at, v.storage_path, v.duration_ms
      FROM clip_hooks h LEFT JOIN videos v ON v.id = h.hook_video_id
      WHERE h.clip_id = ${clipId} ORDER BY h.created_at DESC LIMIT 20`
    const hooks = await Promise.all(rows.map(async ({ storage_path, choices, choice_index, ...r }) => ({
      ...r,
      url: storage_path && r.status === 'ready' ? await signGet(storage_path) : null,
      choices_left: Math.max(0, (Array.isArray(choices) ? choices.length : 0) - (r.kind === 'make' ? 0 : choice_index + 1)),
    })))
    return { enabled: true, hooks, prices }
  } catch (e) {
    return notReady(e)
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
  parentId?: string
  plan?: unknown
  mood?: string
  events?: unknown
  choices?: unknown
  choiceIndex?: number
}

/** The row, its credits and its job together: a hook that can't be paid for queues nothing */
async function queueHook(userId: string, clipId: string, h: NewHook): Promise<void> {
  const mode = creditsMode()
  if (mode !== 'off') await ensureCreditsSchema()
  await sql.begin(async tx => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO clip_hooks (clip_id, user_id, kind, parent_id, plan, mood, events, choices, choice_index)
      VALUES (${clipId}, ${userId}, ${h.kind}, ${h.parentId ?? null}, ${h.plan == null ? null : tx.json(h.plan as never)}, ${h.mood ?? null},
        ${h.events == null ? null : tx.json(h.events as never)}, ${h.choices == null ? null : tx.json(h.choices as never)}, ${h.choiceIndex ?? 0})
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
export async function makeHook(userId: string, clipId: string, body: { pay?: unknown }): Promise<HooksState> {
  needOn()
  const clip = await ownClip(userId, clipId)
  if (clip.end_ms - clip.start_ms < HOOK_MIN_CLIP_MS) {
    throw Object.assign(new Error('This clip is too short for a hook. It needs to be at least 15 seconds long.'), { status: 400, expose: true })
  }
  try {
    if (!(await making(clipId))) {
      askToPay(HOOK_CREDITS, body.pay, 'Making a hook')
      await queueHook(userId, clipId, { kind: 'make', price: HOOK_CREDITS })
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
export async function anotherHook(userId: string, clipId: string, body: { pay?: unknown }): Promise<HooksState> {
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
      events: last.events, choices, choiceIndex: next,
    })
  } catch (e) {
    if ((e as { code?: string })?.code === '23505') return getHooks(userId, clipId)
    if ((e as { status?: number })?.status) throw e
    return notReady(e)
  }
  return getHooks(userId, clipId)
}

/** "Change style": the same moment in another look (1 credit) */
export async function restyleHook(userId: string, clipId: string, body: { mood?: unknown; pay?: unknown }): Promise<HooksState> {
  needOn()
  await ownClip(userId, clipId)
  const mood = String(body.mood ?? '')
  if (!(HOOK_MOODS as readonly string[]).includes(mood)) throw Object.assign(new Error('Pick a style.'), { status: 400, expose: true })
  try {
    if (await making(clipId)) return getHooks(userId, clipId)
    const last = await lastMade(clipId)
    if (!last?.plan) throw Object.assign(new Error('Make a hook first.'), { status: 400, expose: true })
    if (last.mood === mood) throw Object.assign(new Error('The hook already has this style.'), { status: 409, expose: true })
    askToPay(HOOK_REDO_CREDITS, body.pay, 'Changing the hook style')
    await queueHook(userId, clipId, {
      kind: 'restyle', price: HOOK_REDO_CREDITS, parentId: last.id, plan: last.plan, mood,
      events: last.events, choices: last.choices, choiceIndex: last.kind === 'make' ? -1 : last.choice_index,
    })
  } catch (e) {
    if ((e as { code?: string })?.code === '23505') return getHooks(userId, clipId)
    if ((e as { status?: number })?.status) throw e
    return notReady(e)
  }
  return getHooks(userId, clipId)
}
