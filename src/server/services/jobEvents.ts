import sql from '@/lib/db'
import { ensureJobEventsSchema, resetJobEventsSchemaForTest } from './jobEventsSchema'

/**
 * Timing events (spec 015 stage 0, T001): one row in job_events when a step starts, ends, fails or starts again, so a
 * video's whole run (upload here, then the worker's jobs: its src/lib/events.ts) reads back as a timeline.
 *
 * JOB_EVENTS=on turns it on; unset (default) or any other value: nothing happens, not even a query. Nothing here
 * throws or is awaited on the user's path: a slow or broken database only loses events (logged once), never an upload.
 */
export type EventStatus = 'start' | 'end' | 'failed' | 'retry'
export interface JobEventInput { videoId?: string | null; jobId?: string | null; step: string; status: EventStatus; meta?: Record<string, unknown> }

export const jobEventsOn = (): boolean => process.env.JOB_EVENTS === 'on'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOrNull = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null)

let warned = false
function logOnce(err: unknown): void {
  if (warned) return
  warned = true
  console.warn('[events] timing event not written (further ones are not logged):', err instanceof Error ? err.message : err)
}

/** Writes one event (a 'start' of a job that already started is written as 'retry', as the worker does). Never throws. */
export function recordEvent(e: JobEventInput): Promise<void> {
  if (!jobEventsOn()) return Promise.resolve()
  return (async () => {
    const videoId = uuidOrNull(e.videoId), jobId = uuidOrNull(e.jobId)
    const meta = e.meta ? JSON.stringify(e.meta) : null
    await ensureJobEventsSchema()
    if (e.status === 'start' && jobId) {
      await sql`INSERT INTO job_events (video_id, job_id, step, status, meta)
        SELECT ${videoId}::uuid, ${jobId}::uuid, ${e.step},
          CASE WHEN EXISTS (SELECT 1 FROM job_events WHERE job_id = ${jobId}::uuid AND status IN ('start', 'retry')) THEN 'retry' ELSE 'start' END,
          ${meta}::jsonb`
    } else {
      await sql`INSERT INTO job_events (video_id, job_id, step, status, meta) VALUES (${videoId}::uuid, ${jobId}::uuid, ${e.step}, ${e.status}, ${meta}::jsonb)`
    }
  })().catch(logOnce)
}

/**
 * An upload's start (signed to begin: no video yet) or end (its video made). The two are joined by the stored file's
 * own name (time + random part + extension) — never the user's id or the file's real name. Not awaited by callers.
 */
export function uploadEvent(status: 'start' | 'end', u: { videoId?: string; key: string; bytes?: number; asset?: boolean }): void {
  if (!jobEventsOn()) return
  try {
    const file = String(u.key).split('/').pop()
    void recordEvent({ videoId: u.videoId, step: 'upload', status, meta: { file, bytes: u.bytes, ...(u.asset ? { asset: true } : {}) } })
  } catch (err) {
    logOnce(err)
  }
}

/** Tests: the table made again, errors logged again */
export function resetJobEventsForTest(): void { warned = false; resetJobEventsSchemaForTest() }
