import sql from '@/lib/db'

let ready: Promise<void> | null = null
/**
 * The timing events table (spec 015 stage 0, T001), made once per process on first use (only with JOB_EVENTS=on:
 * jobEvents.ts). The worker makes the same table (src/schema015/events.ts), so the order of deploys doesn't matter.
 * Add-only. A try that failed (a dropped connection) is tried again next time.
 */
export function ensureJobEventsSchema(): Promise<void> {
  ready ??= (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS job_events (
        id BIGSERIAL PRIMARY KEY,
        video_id UUID NULL,
        job_id UUID NULL,
        step TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('start', 'end', 'failed', 'retry')),
        at TIMESTAMPTZ DEFAULT now(),
        meta JSONB
      )`
    await sql`CREATE INDEX IF NOT EXISTS job_events_video_at_idx ON job_events (video_id, at)`
    await sql`CREATE INDEX IF NOT EXISTS job_events_job_idx ON job_events (job_id) WHERE job_id IS NOT NULL`
  })().catch(e => { ready = null; throw e })
  return ready
}

/** Tests: made again on next use */
export function resetJobEventsSchemaForTest(): void { ready = null }
