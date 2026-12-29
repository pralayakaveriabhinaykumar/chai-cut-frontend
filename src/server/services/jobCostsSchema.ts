/**
 * Spec 015 stage 8 (T100): what each job cost (job_costs) and the dated price table (prices). The worker writes them
 * (src/schema015/cost.ts there, the same SQL, with the seed prices); the website only makes them, so the order of
 * deploys doesn't matter. Add-only. Nothing on the website reads them yet: call ensureJobCostsSchema() before the
 * first read (an admin cost page).
 */
import sql from '@/lib/db'

export const JOB_COSTS_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS job_costs (
      job_id uuid, video_id uuid, user_id uuid, feature text, modal_s real, gpu text,
      tokens_in int, tokens_out int, model text, worker_s real, inr real, at timestamptz DEFAULT now()
    )`,
  `CREATE INDEX IF NOT EXISTS job_costs_feature_at ON job_costs (feature, at)`,
  `CREATE INDEX IF NOT EXISTS job_costs_at ON job_costs (at)`,
  `CREATE TABLE IF NOT EXISTS prices (
      item text, unit text, inr real, from_date date, PRIMARY KEY (item, from_date)
    )`,
]

export async function makeJobCostsTables(db: { unsafe: (q: string) => PromiseLike<unknown> }): Promise<void> {
  for (const q of JOB_COSTS_DDL) await db.unsafe(q)
}

let ready: Promise<void> | null = null
/** The tables, made once per process (a failure is retried on the next call) */
export function ensureJobCostsSchema(): Promise<void> {
  ready ??= makeJobCostsTables(sql).catch(e => { ready = null; throw e })
  return ready
}
