import sql from '@/lib/db'

/**
 * Spec 015 base-safety tables, made once per process (the worker makes the same: src/schema015/safety.ts).
 * Add-only. videos.upload_id: the browser's id for the upload (T044). spend_guard: a feature whose spend
 * jumped is paused while its row is there (T043, the worker writes it; deleting the row resumes it).
 */
let ready: Promise<void> | null = null
export function ensureSafetySchema(): Promise<void> {
  ready ??= (async () => {
    await sql`ALTER TABLE videos ADD COLUMN IF NOT EXISTS upload_id TEXT`
    await sql`CREATE TABLE IF NOT EXISTS spend_guard (feature TEXT PRIMARY KEY, paused_since TIMESTAMPTZ DEFAULT now(), reason TEXT)`
  })().catch(e => { ready = null; throw e })
  return ready
}
