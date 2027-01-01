import sql from '@/lib/db'

/**
 * What was deleted or reset, when and for which account (plan task 2.9): one row, written in the same transaction as
 * the change, so neither is there without the other. Ids and counts only, never an email, a name or a title. Kept a
 * year, also after the account is gone (user_id has no link to users on purpose). Credits have their own: credit_ledger.
 */
export type Recorded = 'account_deleted' | 'password_changed' | 'password_reset' | 'videos_deleted' | 'clips_deleted' | 'brand_kit_deleted'

let ready: Promise<void> | null = null
/** Before the transaction that calls record() */
export function ensureRecords(): Promise<void> {
  // (IF NOT EXISTS alone fails when two copies of the site make it at one moment)
  ready ??= sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('make account_records'))`
    await tx`
      CREATE TABLE IF NOT EXISTS account_records (
        id BIGSERIAL PRIMARY KEY,
        at TIMESTAMPTZ NOT NULL DEFAULT now(),
        user_id TEXT NOT NULL,
        what TEXT NOT NULL,
        ids TEXT[] NOT NULL DEFAULT '{}'
      )`
    await tx`CREATE INDEX IF NOT EXISTS account_records_user ON account_records (user_id, at DESC)`
  }).then(() => {}).catch(e => { ready = null; throw e })
  return ready
}

/** `tx`: the change's own transaction (typed as the plain client here, as the services pass it on) */
export async function record(tx: typeof sql, userId: string, what: Recorded, ids: string[] = []): Promise<void> {
  await tx`INSERT INTO account_records (user_id, what, ids) VALUES (${userId}, ${what}, ${ids})`
  if (Math.random() < 0.01) await tx`DELETE FROM account_records WHERE at < now() - interval '1 year'`
}
