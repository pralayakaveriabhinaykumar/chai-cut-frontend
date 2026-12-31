import sql from '@/lib/db'
import { cleanLook, type ClipLook } from '@/lib/shared/look'

// ── Video enhancement and colour grading (owner, 31 Dec 2026) ──────────────────
// Two tools of the editor, a switch each, off by default (the worker has the same two): VIDEO_ENHANCE=on, COLOUR_GRADE=on.
// The creator's choice is saved with the clip (clips.look: services/clips.ts saveClip). Colour needs nothing else: the browser draws it
// and the export draws it again. Enhancing needs the footage measured first, by the worker (jobs/read_look.ts), into clips.look_read.

const on = (v: string | undefined) => (v ?? '').trim().toLowerCase() === 'on'
export const videoEnhanceOn = (env: Record<string, string | undefined> = process.env) => on(env.VIDEO_ENHANCE)
export const colourGradeOn = (env: Record<string, string | undefined> = process.env) => on(env.COLOUR_GRADE)

/** What a save keeps with one switch off: the editor was never given that tool's choice, so what the clip has of it stays */
export function keepOffTool(sent: ClipLook | null, saved: ClipLook | null): ClipLook | null {
  const off = !videoEnhanceOn() ? 'enhance' : !colourGradeOn() ? 'grade' : null
  if (!off || !saved) return sent
  const other = off === 'enhance' ? 'grade' : 'enhance'
  const parts = saved.parts.flatMap(p => (p[off] !== undefined ? [{ a: p.a, b: p.b, [off]: p[off] } as ClipLook['parts'][number]] : []))
  for (const p of sent?.parts ?? []) {
    if (p[other] === undefined) continue
    const same = parts.find(q => q.a === p.a && q.b === p.b)
    if (same) Object.assign(same, { [other]: p[other] }); else parts.push({ a: p.a, b: p.b, [other]: p[other] })
  }
  return cleanLook({ [off]: saved[off], [other]: sent?.[other] ?? null, parts, trail: { [off]: saved.trail?.[off], [other]: sent?.trail?.[other] } })
}

export interface LookReadState {
  /** none: never measured; unavailable: the worker that does it isn't deployed yet */
  status: 'none' | 'queued' | 'running' | 'done' | 'failed' | 'unavailable'
  error: string | null
  read: unknown
}
const NONE: LookReadState = { status: 'none', error: null, read: null }
const FAILED = 'Checking this video stopped before it was done. Nothing was changed. Try again in a minute.'
/** Not heard from for this long: it has stopped */
const STUCK_MS = 15 * 60_000
const MOST_MS = 6 * 60_000

type Saved = { job_id?: string; status?: string; at?: number; video_id?: string; read?: unknown }
async function ownClip(userId: string, clipId: string) {
  const [c] = await sql<{ user_id: string; video_id: string; start_ms: number; end_ms: number; look_read: Saved | null; made: boolean; job: string | null }[]>`
    SELECT v.user_id, c.video_id, c.start_ms, c.end_ms, to_jsonb(c)->'look_read' AS look_read, to_jsonb(c) ? 'look_read' AS made,
      (SELECT j.status FROM jobs j WHERE j.id::text = to_jsonb(c)->'look_read'->>'job_id') AS job
    FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
  if (!c) throw Object.assign(new Error('Clip not found'), { status: 404 })
  if (c.user_id !== userId) throw Object.assign(new Error('Forbidden'), { status: 403 })
  return c
}

export async function getLookRead(userId: string, clipId: string): Promise<LookReadState> {
  if (!videoEnhanceOn()) return { ...NONE, status: 'unavailable' }
  const c = await ownClip(userId, clipId)
  if (!c.made) return { ...NONE, status: 'unavailable' }
  const r = c.look_read
  if (!r?.status) return NONE
  if (r.status === 'done') return r.video_id === c.video_id ? { status: 'done', error: null, read: r.read ?? null } : NONE
  if (r.status === 'failed' || c.job === 'failed' || c.job === null || Date.now() - Number(r.at ?? 0) > STUCK_MS) return { status: 'failed', error: FAILED, read: null }
  return { status: r.status === 'running' ? 'running' : 'queued', error: null, read: null }
}

/** Measure [start_ms, end_ms] of the source video (the clip as it is in the editor). Pressed twice: the one already going */
export async function startLookRead(userId: string, clipId: string, body: { start_ms?: unknown; end_ms?: unknown }): Promise<LookReadState> {
  const now = await getLookRead(userId, clipId)
  if (now.status === 'queued' || now.status === 'running' || now.status === 'unavailable') return now
  const c = await ownClip(userId, clipId)
  let a = Math.round(Number(body.start_ms)), b = Math.round(Number(body.end_ms))
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) { a = Number(c.start_ms); b = Number(c.end_ms) }
  a = Math.max(0, a); b = Math.min(b, a + MOST_MS)
  const id = crypto.randomUUID()
  const mark = { job_id: id, status: 'queued', start_ms: a, end_ms: b, at: Date.now() }
  // (two presses at once: the second finds the first's mark and queues nothing)
  await sql.begin(async tx => {
    const was = c.look_read?.job_id ?? null
    const [mine] = await tx`UPDATE clips SET look_read = ${sql.json(mark as never)} WHERE id = ${clipId} AND look_read->>'job_id' IS NOT DISTINCT FROM ${was} RETURNING id`
    if (mine) await tx`INSERT INTO jobs (id, type, payload, status) VALUES (${id}, 'read_look', ${sql.json({ clip_id: clipId, start_ms: a, end_ms: b, user_id: userId, video_id: c.video_id })}, 'queued')`
  })
  return getLookRead(userId, clipId)
}
