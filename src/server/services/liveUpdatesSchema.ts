import type postgres from 'postgres'

/**
 * Live updates (spec 015 T071): a trigger on `jobs` that tells listening website copies (NOTIFY
 * live_updates) when a job's status or its reading progress (payload.read_pct) changes. The worker
 * is not changed: every job update it already makes is seen here.
 *
 * Kept as small as it can be, because it runs inside the worker's own UPDATEs:
 * - only AFTER UPDATE OF status, payload, and only when the status or read_pct really changed
 *   (heartbeats `SET updated_at`, other payload writes and INSERTs never fire it);
 * - the message is ids + status + progress, each cut short, so it is far under Postgres's 8000-byte
 *   limit whatever the payload holds; it can't fail on odd payloads (null, arrays, strings);
 * - made only when missing (CREATE TRIGGER locks jobs for a moment), under an advisory lock, and with
 *   a short lock_timeout so it never queues behind a long transaction (and every job write behind it);
 * - quiet when Postgres's NOTIFY queue is over half full (a stuck listener), so pg_notify can never
 *   fail and take the worker's UPDATE with it;
 * - made only when the column types are the expected ones (payload json/jsonb), else nothing is made;
 * - called only when LIVE_UPDATES=on (api/events), so with the switch unset nothing is made at all.
 *
 * Add-only. To take it away by hand (not done by code): DROP TRIGGER IF EXISTS live_updates_job ON jobs;
 */

export const FUNCTION_SQL = `CREATE OR REPLACE FUNCTION live_updates_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- (a full NOTIFY queue would make pg_notify fail, and the worker's UPDATE with it: stay quiet then)
  IF pg_notification_queue_usage() < 0.5 THEN
  PERFORM pg_notify('live_updates', json_build_object(
    'id', NEW.id,
    'k', left(NEW.type::text, 40),
    's', left(NEW.status::text, 20),
    'u', left(NEW.payload->>'user_id', 40),
    'v', left(NEW.payload->>'video_id', 40),
    'c', left(NEW.payload->>'clip_id', 40),
    'p', left(NEW.payload->>'read_pct', 8))::text);
  END IF;
  RETURN NULL;
END $$`

export const TRIGGER_SQL = `CREATE TRIGGER live_updates_job AFTER UPDATE OF status, payload ON jobs
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR (OLD.payload->>'read_pct') IS DISTINCT FROM (NEW.payload->>'read_pct'))
  EXECUTE FUNCTION live_updates_notify()`

/** Its own advisory lock (the worker's new-job trigger uses 20261028) */
const LOCK_KEY = 20261227

/**
 * Makes the trigger if it is missing. true: it is there; false: no suitable jobs table (nothing made).
 * Throws when it can't get its locks in time (the caller tries again later).
 */
export async function ensureLiveUpdatesTrigger(sql: postgres.Sql, opts: { lockTimeoutMs?: number } = {}): Promise<boolean> {
  const lockMs = Math.max(100, Math.min(10_000, Math.round(opts.lockTimeoutMs ?? 3000)))
  return sql.begin(async tx => {
    await tx.unsafe(`SET LOCAL lock_timeout = '${lockMs}ms'`)
    await tx`SELECT pg_advisory_xact_lock(${LOCK_KEY})`
    const cols = await tx<{ name: string; type: string }[]>`
      SELECT attname AS name, format_type(atttypid, atttypmod) AS type FROM pg_attribute
      WHERE attrelid = to_regclass('jobs') AND attnum > 0 AND NOT attisdropped`
    const type = Object.fromEntries(cols.map(c => [c.name, c.type]))
    if (!type.id || !type.type || !type.status || !(type.payload === 'jsonb' || type.payload === 'json')) return false
    const [made] = await tx`SELECT 1 FROM pg_trigger WHERE tgname = 'live_updates_job' AND tgrelid = to_regclass('jobs')`
    if (made) return true
    await tx.unsafe(FUNCTION_SQL)
    await tx.unsafe(TRIGGER_SQL)
    return true
  }) as Promise<boolean>
}
