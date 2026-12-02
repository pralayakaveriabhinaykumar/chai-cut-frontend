import sql from '@/lib/db'
import { COMPANY } from '@/lib/company'
import { PLANS } from '@/lib/plans'
import { agencyConfirmEmail, agencySupportEmail, checkAgencyRequest } from '@/lib/agencyRequest'
import { getUserPlan } from './quota'

// Requests for the Agency plan (user, 2026-12-02): saved first (an email that fails loses nothing), then support@
// gets the answers by email (Reply-To: the person) and the person gets a short "we got it". One open request per
// account; the team gives the plan from the admin app (later), which can mark a request done. lib/agencyRequest.ts
// has the fields, the checks and the emails.

const fail = (message: string, status: number, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), { status, expose: true, ...extra })

/** At most this many requests an account can send in a day (an open one stops a second anyway; this is for scripts) */
const PER_DAY = 3

let ready: Promise<void> | null = null
export function ensureAgencyRequests(): Promise<void> {
  ready ??= sql`
    CREATE TABLE IF NOT EXISTS agency_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      email TEXT NOT NULL,
      answers JSONB NOT NULL,
      -- new: waiting for the team · contacted · done (plan given) · declined
      status TEXT NOT NULL DEFAULT 'new',
      emailed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`
    .then(() => sql`CREATE INDEX IF NOT EXISTS agency_requests_user_idx ON agency_requests (user_id, created_at DESC)`)
    .then(() => undefined).catch(e => { ready = null; throw e })
  return ready
}

export interface AgencyRequestState { status: string; createdAt: Date }

/** This account's open request (new or contacted), if any: the pricing page shows it instead of the button */
export async function openAgencyRequest(userId: string): Promise<AgencyRequestState | null> {
  await ensureAgencyRequests()
  const [r] = await sql<{ status: string; created_at: Date }[]>`
    SELECT status, created_at FROM agency_requests WHERE user_id = ${userId} AND status IN ('new', 'contacted')
    ORDER BY created_at DESC LIMIT 1`
  return r ? { status: r.status, createdAt: r.created_at } : null
}

/**
 * A request from a signed-in account: checked (400 with each field's problem), refused while one is open (409) or
 * past PER_DAY a day (429), saved, then emailed. `send`: the mailer (passed in, for the tests).
 */
export async function createAgencyRequest(
  user: { id: string; email: string },
  raw: Record<string, unknown> | null,
  send: (to: string, m: { subject: string; html: string; text: string }, opts?: { replyTo?: string }) => Promise<void>,
  base: string,
): Promise<AgencyRequestState> {
  // A hidden field people never see (a spam trap): filled in, it is a script — answered as if sent, nothing kept
  if (raw && typeof raw.fax === 'string' && raw.fax.trim()) return { status: 'new', createdAt: new Date() }
  const checked = checkAgencyRequest(raw)
  if (!checked.ok) throw fail('Some answers are missing.', 400, { fields: checked.errors })
  if (!user.email) throw fail('Your account has no email address to answer you on.', 400)
  await ensureAgencyRequests()
  const row = await sql.begin(async tx => {
    // (one request at a time per account, even from two tabs at once)
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`agency:${user.id}`}))`
    const [open] = await tx<{ created_at: Date }[]>`
      SELECT created_at FROM agency_requests WHERE user_id = ${user.id} AND status IN ('new', 'contacted') ORDER BY created_at DESC LIMIT 1`
    if (open) {
      const when = open.created_at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
      throw fail(`You already sent a request on ${when}. We'll be in touch soon.`, 409)
    }
    const [{ n }] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM agency_requests WHERE user_id = ${user.id} AND created_at > now() - interval '1 day'`
    if (n >= PER_DAY) throw fail('Too many requests today. Please try again tomorrow, or write to us.', 429)
    const [made] = await tx<{ id: string; created_at: Date }[]>`
      INSERT INTO agency_requests (user_id, email, answers) VALUES (${user.id}, ${user.email}, ${tx.json(checked.value as never)})
      RETURNING id, created_at`
    return made
  })
  // The emails: support@ first (what matters), then the person. A failure is logged; the request stays saved.
  const planName = PLANS[await getUserPlan(user.id).catch(() => 'free' as const)]?.name ?? 'No plan'
  try {
    await send(COMPANY.email, agencySupportEmail(checked.value, user.email, row.created_at, planName), { replyTo: user.email })
    await sql`UPDATE agency_requests SET emailed_at = now() WHERE id = ${row.id}`
  } catch (e) {
    console.error('[agency] request not emailed to support:', e instanceof Error ? e.message : e)
  }
  await send(user.email, agencyConfirmEmail(checked.value, base)).catch(e => console.error('[agency] confirmation not sent:', e instanceof Error ? e.message : e))
  return { status: 'new', createdAt: row.created_at }
}
