import { ensureRecords, record } from '@/server/records'
import crypto from 'node:crypto'
import sql from '@/lib/db'
import { accountLock } from '@/server/services/accountDeletion'
import { blockedBefore } from '@/server/services/deletedAccounts'
import { AUTH } from '@/components/auth/strings'
import { hashPassword, validatePassword, verifyPassword } from './password'
import { generateOtp, hashOtp, verifyOtpHash } from './otp'
import { sendOtpEmail } from './mailer'
import { allowCodeSend, clearLoginFailures } from './limits'
import { endSessions, ensureDevicesSchema } from './devices'

const OTP_TTL_MS = 10 * 60 * 1000   // 10 minutes
const MAX_ATTEMPTS = 5

// ── Signup ────────────────────────────────────────────────────────────────────

export async function signupUser(email: string, password: string, ip = 'unknown'): Promise<void> {
  const norm = email.toLowerCase().trim()

  const pwErr = validatePassword(password)
  if (pwErr) throw Object.assign(new Error(pwErr), { status: 400 })
  // An account with this email that Shortcut blocked was deleted (deletedAccounts.ts): it can't sign up again
  if (await blockedBefore(norm)) throw Object.assign(new Error(AUTH.errors.blocked), { status: 403 })

  const [existing] = await sql`
    SELECT id, "emailVerified", password_hash FROM users WHERE email = ${norm}
  `

  const taken = (hasPassword: boolean) => {
    // (made with Google: no password)
    const msg = hasPassword ? 'An account with this email already exists' : 'This email already has an account — use Continue with Google'
    return Object.assign(new Error(msg), { status: 409 })
  }
  if (existing?.emailVerified) throw taken(!!existing.password_hash)

  // (a code is about to be sent: at most once a minute to an email, and a few a day: limits.ts)
  await allowCodeSend(norm, ip)
  const passwordHash = await hashPassword(password)

  // Signed up before, its code never entered: with the same password, just a new code. With another one it may be someone
  // else, and the code goes to the email's owner whoever asked: no password is kept, the one sent with the code counts
  // (verifyOtp). Never on an account confirmed in the meantime.
  if (!(existing?.password_hash && await verifyPassword(password, existing.password_hash as string))) {
    const [kept] = await sql`
      INSERT INTO users (id, email, password_hash) VALUES (${crypto.randomUUID()}, ${norm}, ${passwordHash})
      ON CONFLICT (email) DO UPDATE SET password_hash = NULL WHERE users."emailVerified" IS NULL
      RETURNING id`
    if (!kept) throw taken(true)
  }

  await issueOtp(norm, 'signup')
}

// ── One form for signing in and up ───────────────────────────────────────────

/**
 * What the sign-in form does with an email (user, 2026-10-31: one form, one way through):
 * 'password' — an account that signs in with a password; 'google' — one made with Google, no
 * password yet; 'none' — no account (or a signup whose code was never entered): the form turns
 * into "create your account". It says whether an email has an account — accepted by the user.
 */
export async function accountStatus(email: string): Promise<'password' | 'google' | 'none' | 'deleted' | 'blocked'> {
  const norm = email.toLowerCase().trim()
  const [u] = await sql`SELECT "emailVerified", password_hash FROM users WHERE email = ${norm}`
  // (no account yet, but one with this email was blocked and deleted: the form says it's blocked, as for a blocked account)
  if (!u?.emailVerified) return await blockedBefore(norm) ? 'blocked' : 'none'
  // Deleted or blocked by Shortcut's admin (accountDeletion.ts): the form says so instead of asking for the password
  const lock = await accountLock({ email: norm })
  if (lock.state !== 'ok') return lock.state
  return u.password_hash ? 'password' : 'google'
}

// ── OTP issue / verify ────────────────────────────────────────────────────────

export async function issueOtp(
  email: string,
  purpose: 'signup' | 'password_reset',
): Promise<void> {
  await sql`DELETE FROM verification_otps WHERE email = ${email} AND purpose = ${purpose}`

  const otp = generateOtp()
  const expiresAt = new Date(Date.now() + OTP_TTL_MS)

  await sql`
    INSERT INTO verification_otps (email, otp_hash, purpose, expires_at)
    VALUES (${email}, ${hashOtp(otp)}, ${purpose}, ${expiresAt})
  `

  await sendOtpEmail(email, otp, purpose)
}

/**
 * The emailed code is right, or it throws. A sign-up's is sent with the password its person chose: that one opens the
 * account, whatever anyone else signed up with in the meantime. Without it (an app from before 2 Jan 2027) the sign-up's
 * own password stays, unless two different ones were given for the email: then none (Forgot password sets one).
 */
export async function verifyOtp(
  email: string,
  otp: string,
  purpose: 'signup' | 'password_reset',
  password?: string,
): Promise<void> {
  const norm = email.toLowerCase().trim()
  const own = purpose === 'signup' && password ? password : null, pwErr = own && validatePassword(own)
  if (pwErr) throw Object.assign(new Error(pwErr), { status: 400 })

  const [row] = await sql`
    SELECT id, otp_hash, attempts, expires_at
    FROM verification_otps
    WHERE email = ${norm} AND purpose = ${purpose}
    ORDER BY created_at DESC LIMIT 1
  `

  if (!row) {
    throw Object.assign(new Error('No code found. Please request a new one.'), { status: 400 })
  }
  if (new Date(row.expires_at) < new Date()) {
    throw Object.assign(new Error('Code expired. Please request a new one.'), { status: 400 })
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    throw Object.assign(new Error('Too many attempts. Please request a new code.'), { status: 429 })
  }

  // The try is taken in the database before checking: of many guesses at the same moment, only MAX_ATTEMPTS get one
  const [mine] = await sql`
    UPDATE verification_otps SET attempts = attempts + 1 WHERE id = ${row.id} AND attempts < ${MAX_ATTEMPTS} RETURNING attempts`
  if (!mine) throw Object.assign(new Error('Too many attempts. Please request a new code.'), { status: 429 })

  if (!verifyOtpHash(otp.trim(), row.otp_hash)) {
    const left = MAX_ATTEMPTS - Number(mine.attempts)
    const msg = left > 0
      ? `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} remaining.`
      : 'Too many incorrect attempts. Please request a new code.'
    throw Object.assign(new Error(msg), { status: 400 })
  }

  // Valid — consume it (once: the same code sent twice at the same moment, the second finds it gone)
  const used = await sql`DELETE FROM verification_otps WHERE id = ${row.id} RETURNING id`
  if (!used.length) throw Object.assign(new Error('This code was already used. Please request a new one.'), { status: 400 })

  if (purpose === 'signup') {
    const hash = own && await hashPassword(own)
    await sql`UPDATE users SET "emailVerified" = NOW(), password_hash = COALESCE(${hash}, password_hash) WHERE email = ${norm} AND "emailVerified" IS NULL`
  }
}

// ── Password reset ────────────────────────────────────────────────────────────

export async function requestPasswordReset(email: string, ip = 'unknown'): Promise<void> {
  const norm = email.toLowerCase().trim()
  // Counted before looking the email up, so the answer is the same whether it has an account or not
  await allowCodeSend(norm, ip)
  // Don't reveal whether the email exists
  const [user] = await sql`
    SELECT id FROM users WHERE email = ${norm} AND "emailVerified" IS NOT NULL
  `
  if (!user) return
  await issueOtp(norm, 'password_reset')
}

export async function resetPassword(
  email: string,
  otp: string,
  newPassword: string,
): Promise<void> {
  const norm = email.toLowerCase().trim()

  const pwErr = validatePassword(newPassword)
  if (pwErr) throw Object.assign(new Error(pwErr), { status: 400 })

  await verifyOtp(norm, otp, 'password_reset')

  const passwordHash = await hashPassword(newPassword)
  await ensureDevicesSchema()
  await ensureRecords()
  // (whoever knew the old password is signed out everywhere, the website and the phone app)
  await sql.begin(async tx => {
    const [user] = await tx<{ id: string }[]>`UPDATE users SET password_hash = ${passwordHash} WHERE email = ${norm} RETURNING id`
    if (!user) return
    await endSessions(user.id, 'password', undefined, tx as unknown as typeof sql)
    await record(tx as unknown as typeof sql, user.id, 'password_reset')
  })
  // (a new password: its owner is no longer locked out by the wrong tries before it)
  await clearLoginFailures(norm)
}

/**
 * "Send the code again": only to an email waiting for one — a signup whose code isn't entered yet, or
 * a password reset for an account. Anything else sends nothing and answers the same, so this can't
 * be used to email codes to anyone.
 */
export async function resendOtp(email: string, purpose: 'signup' | 'password_reset', ip = 'unknown'): Promise<void> {
  const norm = email.toLowerCase().trim()
  await allowCodeSend(norm, ip)
  const [u] = await sql`SELECT "emailVerified" FROM users WHERE email = ${norm}`
  if (!u) return
  if (purpose === 'signup' ? u.emailVerified : !u.emailVerified) return
  await issueOtp(norm, purpose)
}
