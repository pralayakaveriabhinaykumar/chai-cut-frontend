/**
 * The editor's AI B-rolls panel, per shot (Agentic B-roll stage 4, 2026-12-28):
 *   • Find stock — our free libraries searched for one moment (the shot's searches / subject), for Swap
 *   • Make again — a new AI picture for the moment, with the creator's note: a worker job
 *     (backend jobs/ai_broll_shot.ts; its table ai_broll_remakes is made by the worker), polled by the editor
 *   • Every swap, remake, removal and own upload, with its reason (broll_feedback, made here): what teaches
 *     the planner later (plan: "your best source for improving the planner")
 * Make again is free for now, with a daily limit; its credit price is a launch decision (stage 6).
 */
import sql from '@/lib/db'
import { searchCandidates, brollPhotosOn, type StockCandidate } from './brollPick'
import { brollSharedOn } from '@/lib/aiBrolls'
import { aiBrollAllowed } from '@/lib/aiBrollAccess'

const fail = (message: string, status: number) => Object.assign(new Error(message), { status, expose: true })

/** Make again presses a user may make a day (until it has a credit price) */
export const REMAKES_A_DAY = 20

async function ownClip(userId: string, clipId: string): Promise<{ video_id: string }> {
  const [clip] = await sql<{ video_id: string; user_id: string }[]>`SELECT c.video_id, v.user_id FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
  if (!clip) throw fail('Clip not found', 404)
  if (clip.user_id !== userId) throw fail('Forbidden', 403)
  return clip
}

const text = (x: unknown, n: number) => (typeof x === 'string' ? x.trim().slice(0, n) : '')

/** The searches for one moment: the shot's own, else its subject (2-4 plain English words each) */
export function stockQueries(b: { queries?: unknown; subject?: unknown }): string[] {
  const qs = (Array.isArray(b.queries) ? b.queries : []).map(q => text(q, 60)).filter(q => q && !/[^\x20-\x7e]/.test(q))
  const subject = text(b.subject, 60)
  return [...new Set([...qs, ...(subject ? [subject] : [])])].slice(0, 3)
}

/** Find stock: candidates for one moment from our libraries (free) */
export async function stockForShot(userId: string, clipId: string, b: { queries?: unknown; subject?: unknown; indian?: unknown; photo?: unknown }, noStock = false): Promise<StockCandidate[]> {
  await ownClip(userId, clipId)
  const queries = stockQueries(b)
  if (!queries.length) throw fail('Nothing to search for this moment', 400)
  if (!noStock && !process.env.PIXABAY_API_KEY && !process.env.PEXELS_API_KEY && !brollPhotosOn()) throw fail('Stock footage is not set up on this server', 503)
  const photo = text(b.photo, 60)
  return searchCandidates(queries, { indian: b.indian === true, noStock, ...(photo ? { photo } : {}) })
}

/** The shot as Make again gets it (what the worker's remakeWindow takes) */
export function remakeShot(b: Record<string, unknown>) {
  const len = Number(b.length_ms)
  // (a real moment — a real person, place or event — stays one: never read as a person to make by AI)
  const kind = b.shot_kind === 'concrete' || b.shot_kind === 'named_place' || b.shot_kind === 'person_situation' || b.shot_kind === 'real_moment' || b.shot_kind === 'graphic' ? b.shot_kind : 'person_situation'
  return {
    said: text(b.said, 400), idea: text(b.idea, 200), feeling: text(b.feeling, 60), subject: text(b.subject, 40), kind,
    indian: b.indian !== false, prompt: text(b.prompt, 600), length_ms: Number.isFinite(len) ? Math.max(1500, Math.min(3500, Math.round(len))) : 2500,
    motion: b.motion === 'zoom_out' ? 'zoom_out' as const : 'zoom_in' as const,
    // (B-roll v2 task 9.4: its size, so the worker frames a half close — its remakeRules)
    ...(brollSharedOn() && (b.size === 'half' || b.size === 'full') ? { size: b.size } : {}),
  }
}

/** Make again: queue a new picture for one shot (a B-roll part of the clip) */
/** Chat edits a minute, at most (the daily limit is Make again's: every chat edit counts in it) */
export const CHATS_A_MINUTE = 10

export async function startRemake(userId: string, clipId: string, partId: string, shot: Record<string, unknown>, note: string, kind: 'remake' | 'chat' = 'remake'): Promise<{ id: string }> {
  const clip = await ownClip(userId, clipId)
  // (a picture costs us: only for those AI B-roll is on for, by either button, on the website and the phone)
  const [who] = await sql<{ email: string | null }[]>`SELECT email FROM users WHERE id = ${userId}`
  if (!aiBrollAllowed(process.env, { id: userId, email: who?.email })) throw fail('New AI pictures are not on for this account yet', 404)
  if (!/^[\w-]{1,64}$/.test(partId)) throw fail('Which shot?', 400)
  const s = remakeShot(shot)
  if (!s.said && !s.idea) throw fail('This shot has nothing to make a picture of', 400)
  // a chat edit (AI_BROLL_CHAT=on; the worker's lib/aiBrollChat.ts reads the message and keeps real shots real)
  if (kind === 'chat') {
    if (process.env.AI_BROLL_CHAT !== 'on') throw fail('Changing a shot by typing is not on yet', 404)
    if (!text(note, 300)) throw fail('Type what to change', 400)
  } else {
    if (s.kind === 'named_place') throw fail('A real place is shown only in a real photo: use Find stock.', 400)
    if (s.kind === 'real_moment') throw fail('A real person, place or event is shown only in a real photo: use Find stock.', 400)
    if (s.kind === 'graphic') throw fail('A graphic is changed in the Graphic panel, not made again as a picture.', 400)
  }
  const [{ ok }] = await sql<{ ok: boolean }[]>`SELECT to_regclass('ai_broll_remakes') IS NOT NULL AS ok`
  if (!ok) throw fail('Make again needs the latest worker. Try again after it restarts.', 503)
  try {
    return await sql.begin(async tx => {
      // (one press at a time per person: the counts hold however many are pressed at the same moment)
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`ai-remake:${userId}`}))`
      if (kind === 'chat') {
        const [{ m }] = await tx<{ m: number }[]>`SELECT count(*)::int AS m FROM ai_broll_remakes WHERE user_id = ${userId} AND kind = 'chat' AND created_at > now() - interval '1 minute'`
        if (m >= CHATS_A_MINUTE) throw fail('That is a lot of changes at once: wait a minute and try again.', 429)
      }
      const [{ n }] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM ai_broll_remakes WHERE user_id = ${userId} AND created_at > now() - interval '24 hours'`
      if (n >= REMAKES_A_DAY) throw fail(`You can make ${REMAKES_A_DAY} new pictures a day. Try again tomorrow.`, 429)
      const [busy] = await tx`SELECT 1 FROM ai_broll_remakes WHERE clip_id = ${clipId} AND part_id = ${partId} AND status IN ('queued', 'running')`
      if (busy) throw fail('A new picture for this shot is already being made', 409)
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO ai_broll_remakes ${tx({ clip_id: clipId, user_id: userId, part_id: partId, shot: tx.json(s as never), note: text(note, 300) || null, ...(kind === 'chat' ? { kind } : {}) })} RETURNING id`
      await tx`INSERT INTO jobs (type, payload, status) VALUES ('ai_broll_shot', ${tx.json({ remake_id: row.id, user_id: userId, clip_id: clipId, video_id: clip.video_id } as never)}, 'queued')`
      return { id: row.id }
    })
  } catch (e) {
    // (a worker from before Make again still has the old list of jobs)
    if (/jobs_type_check/.test(e instanceof Error ? e.message : '')) throw fail('Make again needs the latest worker. Try again after it restarts.', 503)
    throw e
  }
}

export interface RemakeStatus {
  status: 'queued' | 'running' | 'done' | 'failed'; video_id: string | null; prompt: string | null; message: string | null
  /** A chat edit's outcome: a reply only, stock searches to look at, a graphic (its video is video_id) or a picture */
  result?: { action: string; queries?: string[] } | null
}

/** Where a Make again press is */
export async function remakeStatus(userId: string, id: string): Promise<RemakeStatus> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw fail('Not found', 404)
  const [row] = await sql<{ status: RemakeStatus['status']; video_id: string | null; prompt: string | null; user_message: string | null; result: { action?: unknown; queries?: unknown } | null }[]>`
    SELECT status, video_id, prompt, user_message, to_jsonb(r) -> 'result' AS result FROM ai_broll_remakes r WHERE id = ${id} AND user_id = ${userId}`
  if (!row) throw fail('Not found', 404)
  const r = row.result && typeof row.result === 'object' ? row.result : null
  return {
    status: row.status, video_id: row.video_id, prompt: row.prompt, message: row.user_message,
    ...(r && typeof r.action === 'string' ? { result: { action: r.action, ...(Array.isArray(r.queries) ? { queries: r.queries.filter((q): q is string => typeof q === 'string').slice(0, 3) } : {}) } } : {}),
  }
}

let feedbackReady: Promise<void> | null = null
function ensureFeedback(): Promise<void> {
  feedbackReady ??= (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS broll_feedback (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        clip_id UUID NOT NULL,
        action TEXT NOT NULL,
        reason TEXT,
        note TEXT,
        shot JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS broll_feedback_created ON broll_feedback (created_at DESC)`
  })().catch(e => { feedbackReady = null; throw e })
  return feedbackReady
}

export const FEEDBACK_ACTIONS = ['swap', 'remake', 'remove', 'own', 'find_stock', 'resize'] as const
export const FEEDBACK_REASONS = ['wrong_idea', 'looks_fake', 'text_or_defect', 'not_here', 'other'] as const

/** One swap, remake, removal or own upload, with why (what the planner learns from) */
export async function logFeedback(userId: string, clipId: string, f: { action?: unknown; reason?: unknown; note?: unknown; shot?: unknown }): Promise<void> {
  if (!FEEDBACK_ACTIONS.includes(f.action as never)) throw fail('Unknown action', 400)
  await ownClip(userId, clipId)
  const s = (f.shot && typeof f.shot === 'object' ? f.shot : {}) as Record<string, unknown>
  const shot = {
    said: text(s.said, 400), idea: text(s.idea, 200), source: text(s.source, 20), shot_kind: text(s.shot_kind, 30),
    prompt: text(s.prompt, 600), from: text(s.from, 80), to: text(s.to, 80), start_ms: Number(s.start_ms) || 0,
  }
  await ensureFeedback()
  await sql`INSERT INTO broll_feedback (user_id, clip_id, action, reason, note, shot)
    VALUES (${userId}, ${clipId}, ${f.action as string}, ${FEEDBACK_REASONS.includes(f.reason as never) ? f.reason as string : null}, ${text(f.note, 300) || null}, ${sql.json(shot as never)})`
  // (B-roll v2 10.1, BROLL_LEARN=on: the press's outcome on the decision the shot names — the action and the reason only)
  await (await import('./brollLearn')).recordOutcome(userId, clipId, f.action as string, f.reason, s.plan_n).catch(e => console.error('[broll] outcome not kept:', e instanceof Error ? e.message : e))
}

/** A shot Make my clips planned but didn't lay, and why (the worker's decision record, ai_broll_runs: 2026-12-28 plan stage 1) */
export interface DroppedShot { id: string; at_ms?: number; idea: string; step: string; why: string }

/** Cleaned from the stored record (only the fields the editor shows, with lengths capped) */
export function droppedOf(record: unknown): DroppedShot[] {
  const shots = (record as { shots?: unknown } | null)?.shots
  if (!Array.isArray(shots)) return []
  return shots.flatMap((s): DroppedShot[] => {
    if (!s || typeof s !== 'object' || (s as { outcome?: unknown }).outcome !== 'dropped') return []
    const r = s as { id?: unknown; start_ms?: unknown; idea?: unknown; events?: unknown }
    const events = Array.isArray(r.events) ? r.events : []
    const last = [...events].reverse().find(e => e && typeof e === 'object' && (e as { action?: unknown }).action === 'drop') as { step?: unknown; why?: unknown } | undefined
    const at = Number(r.start_ms)
    return [{ id: text(r.id, 12), ...(Number.isFinite(at) && at >= 0 ? { at_ms: Math.round(at) } : {}), idea: text(r.idea, 200), step: text(last?.step, 20), why: text(last?.why, 240) }]
  }).slice(0, 30)
}

/** The shots Make my clips left out of a clip, newest record; none when the worker hasn't made the table yet */
export async function droppedShots(userId: string, clipId: string): Promise<DroppedShot[]> {
  await ownClip(userId, clipId)
  const rows = await sql<{ record: unknown }[]>`SELECT record FROM ai_broll_runs WHERE clip_id = ${clipId} ORDER BY created_at DESC LIMIT 1`.catch(() => [])
  return rows.length ? droppedOf(rows[0].record) : []
}
