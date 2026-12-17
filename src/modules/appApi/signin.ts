import type { z } from 'zod'
import sql from '@/lib/db'
import { verifyPassword } from '@/modules/auth/password'
import { startLoginAttempt, loginSucceeded } from '@/modules/auth/limits'
import { accountLock } from '@/server/services/accountDeletion'
import { queueServerEvent } from '@/server/analytics'
import { issueSession, type Device } from './tokens'
import { userRow } from './data'
import type { DeviceInfo, Session } from './contract'

/**
 * Signing in from the app (plan stage 1): the same checks as the website's sign-in (auth.ts), then app tokens
 * (tokens.ts) instead of a cookie.
 */

const err = (status: number, message: string, code: string) => Object.assign(new Error(message), { status, code })

/** Deleted or blocked by Shortcut's admin: no sign-in (the same messages as the website's form) */
export async function checkLock(userId: string): Promise<void> {
  const lock = await accountLock({ id: userId })
  if (lock.state === 'deleted') throw err(403, 'This account was deleted. Check your email for the link to restore it.', 'account_deleted')
  if (lock.state === 'blocked') throw err(403, 'This account is blocked. Contact support@shortcutapp.in.', 'account_blocked')
}

/** Email + password, with the website's lock after many wrong tries (modules/auth/limits.ts) */
export async function passwordUser(email: string, password: string, ip: string): Promise<string> {
  const norm = email.toLowerCase().trim()
  let attempt: string
  try { attempt = await startLoginAttempt(norm, ip) }
  catch (e) {
    if ((e as { code?: string }).code === 'too_many') throw err(429, 'Too many wrong tries. Wait a few minutes and try again.', 'too_many')
    throw e
  }
  const [user] = await sql`SELECT id, password_hash, "emailVerified" FROM users WHERE email = ${norm}`
  const wrong = () => err(401, 'Wrong email or password.', 'wrong_credentials')
  if (!user) throw wrong()
  if (!user.password_hash) {
    if (!user.emailVerified) throw wrong()
    // (made with Google or Apple: no password yet)
    const [linked] = await sql<{ apple: boolean; google: boolean }[]>`
      SELECT bool_or(provider = 'apple') AS apple, bool_or(provider = 'google') AS google FROM accounts WHERE "userId" = ${user.id as string}`
    if (linked?.apple && !linked?.google) throw err(409, 'This email signs in with Apple. Use Continue with Apple.', 'apple_only')
    throw err(409, 'This email signs in with Google. Use Continue with Google.', 'google_only')
  }
  if (!user.emailVerified) throw err(403, 'Confirm your email first: enter the code we sent you.', 'unverified')
  if (!(await verifyPassword(password, user.password_hash as string))) throw wrong()
  await loginSucceeded(norm, attempt)
  await checkLock(user.id as string)
  return user.id as string
}

/** The answer to every successful sign-in: the account and its new app tokens */
export async function sessionFor(
  userId: string, device: z.infer<typeof DeviceInfo>, how: 'email' | 'apple' | 'google', newAccount = false,
): Promise<z.infer<typeof Session>> {
  const d: Device = { platform: device.platform, deviceName: device.deviceName, appVersion: device.appVersion }
  const [tokens, user] = await Promise.all([issueSession(userId, d), userRow(userId)])
  // Google Analytics, as the website's sign-ins (server/analytics.ts): by account id only
  queueServerEvent(newAccount ? 'sign_up' : 'login', { method: how, platform: device.platform ?? 'app' }, userId)
  return { accessToken: tokens.accessToken, accessExpiresAt: tokens.accessExpiresAt, refreshToken: tokens.refreshToken, user, newAccount }
}
