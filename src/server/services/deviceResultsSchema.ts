import sql from '@/lib/db'

let ready: Promise<void> | null = null
/**
 * Spec 015 stage 4: the device_results table, made once per process (add-only). The worker makes the
 * same table (worker src/schema015/device.ts), so the order of deploys doesn't matter.
 */
export function ensureDeviceResultsSchema(): Promise<void> {
  ready ??= (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS device_results (
        video_id UUID NOT NULL,
        task TEXT NOT NULL,
        version INTEGER NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT now(),
        PRIMARY KEY (video_id, task)
      )`
    // (fingerprint reuse looks a hash up among one account's videos)
    await sql`CREATE INDEX IF NOT EXISTS device_results_fingerprint_idx ON device_results ((data->>'hash')) WHERE task = 'fingerprint'`
  })().catch(e => { ready = null; throw e })
  return ready
}
