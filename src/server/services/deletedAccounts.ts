import crypto from 'node:crypto'
import type postgres from 'postgres'
import sql from '@/lib/db'

/**
 * A short note kept when an account is deleted (user, 2026-12-05): so the Trial pack can't be had twice by deleting
 * the account and signing up again with the same email, and an account Shortcut blocked can't come back that way.
 *
 * What a note holds, and nothing more: a one-way code made from the email (never the email itself: an HMAC with the
 * site's own secret, AUTH_SECRET, so it can't be turned back or matched by anyone without it), when the Trial was
 * last noted, and whether the account was blocked.
 *   - Made only for an account that used the Trial or was blocked; anyone else leaves no note.
 *   - Matched on the exact email (case and spaces aside, as everywhere on the site): a different email, even of
 *     someone with the same name, never matches.
 *   - The Trial part counts for 2 years after the deletion; a blocked note is kept for good.
 *   - Support can remove a note (forgetDeletedAccount), e.g. when a work email passed to someone new.
 * No AUTH_SECRET (never on a real site): no notes are made and none are looked up.
 */

/** How long a deleted account's Trial still counts as used (user's choice, 2026-12-05) */
export const TRIAL_NOTE_YEARS = 2

// (NOTES_SECRET: the first AUTH_SECRET, once that is changed: notes made with it must still be found)
const secret = () => process.env.NOTES_SECRET || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || ''

/** The one-way code of an email (null: no secret to make it with) */
export function emailCode(email: string): string | null {
  const key = secret()
  if (!key) return null
  return crypto.createHmac('sha256', key).update(`deleted-account:${email.toLowerCase().trim()}`).digest('hex')
}

let ready: Promise<void> | null = null
export function ensureDeletedAccountsSchema(): Promise<void> {
  ready ??= (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS deleted_accounts (
        email_code TEXT PRIMARY KEY,
        trial_at TIMESTAMPTZ,
        blocked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
  })().catch(e => { ready = null; throw e })
  return ready
}

/** Now and then, Trial-only notes past their 2 years go (blocked notes stay) */
async function sweepOld() {
  if (Math.random() < 0.05) {
    await sql`DELETE FROM deleted_accounts WHERE blocked_at IS NULL AND (trial_at IS NULL OR trial_at < now() - make_interval(years => ${TRIAL_NOTE_YEARS}))`.catch(() => {})
  }
}

/**
 * Note a deleted account (run inside the deletion's own transaction, `tx`), only if it used the Trial or was
 * blocked. A note for the same email made before is kept and brought up to date (a blocked note stays blocked).
 */
export async function noteDeletedAccount(
  tx: postgres.TransactionSql,
  email: string, o: { trialUsed: boolean; blocked: boolean },
): Promise<void> {
  if (!o.trialUsed && !o.blocked) return
  const code = emailCode(email)
  if (!code) return
  await tx`
    INSERT INTO deleted_accounts (email_code, trial_at, blocked_at)
    VALUES (${code}, ${o.trialUsed ? new Date() : null}, ${o.blocked ? new Date() : null})
    ON CONFLICT (email_code) DO UPDATE SET
      trial_at = COALESCE(EXCLUDED.trial_at, deleted_accounts.trial_at),
      blocked_at = COALESCE(deleted_accounts.blocked_at, EXCLUDED.blocked_at)`
}

/** This email's deleted account used the Trial within the last 2 years */
export async function trialUsedBefore(email: string): Promise<boolean> {
  const code = emailCode(email)
  if (!code) return false
  await ensureDeletedAccountsSchema()
  void sweepOld()
  const [n] = await sql`SELECT 1 FROM deleted_accounts WHERE email_code = ${code} AND trial_at > now() - make_interval(years => ${TRIAL_NOTE_YEARS})`
  return !!n
}

/** This email's deleted account had been blocked by Shortcut */
export async function blockedBefore(email: string): Promise<boolean> {
  const code = emailCode(email)
  if (!code) return false
  await ensureDeletedAccountsSchema()
  const [n] = await sql`SELECT 1 FROM deleted_accounts WHERE email_code = ${code} AND blocked_at IS NOT NULL`
  return !!n
}

/** Support: remove an email's note (true if there was one) */
export async function forgetDeletedAccount(email: string): Promise<boolean> {
  const code = emailCode(email)
  if (!code) return false
  await ensureDeletedAccountsSchema()
  const gone = await sql`DELETE FROM deleted_accounts WHERE email_code = ${code} RETURNING 1`
  return gone.length > 0
}
