import crypto from 'node:crypto'
import { SignJWT, jwtVerify, errors as joseErrors } from 'jose'
import sql from '@/lib/db'
import { secrets } from '@/modules/auth/secrets'
import { endSession, isCurrentSession, startSession } from '@/modules/auth/devices'

/**
 * The phone app's sign-in (plan stage 1). The website keeps its session in a cookie; the app gets two tokens instead:
 *   - an ACCESS token: short-lived (ACCESS_TTL_S), sent as "Authorization: Bearer …" with every request. It names the
 *     account and the sign-in (sid). Signed with a key derived from AUTH_SECRET, so only this backend can make one.
 *   - a REFRESH token: long-lived, kept in the phone's secure storage, used only to get new tokens. It changes every
 *     time it is used; only its SHA-256 is stored. If an already-used one comes back, someone copied it: the whole
 *     sign-in is ended.
 *
 * Each app sign-in is also a row of user_sessions (modules/auth/devices.ts), exactly like a website sign-in: the plan's
 * device limit (Trial 1, Starter 2, Pro 3) counts phones and browsers together, Shortcut's admin "sign out everywhere"
 * reaches the app, and signing out frees the place.
 */

export const ACCESS_TTL_S = 60 * 60
/** A sign-in not used for this long has to sign in again (the refresh token stops working) */
export const REFRESH_IDLE_DAYS = 90

const ISSUER = 'shortcut'
const AUDIENCE = 'shortcut-app'

function accessKey(secret: string | undefined = secrets()[0]): Uint8Array {
  if (!secret) throw new Error('AUTH_SECRET is not set')
  // (a key of its own, derived from the site's secret: an app token can never pass as a website cookie or the reverse)
  return new Uint8Array(crypto.hkdfSync('sha256', secret, 'shortcut-app', 'app-access-token-v1', 32))
}

export const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex')
const newRefreshToken = (): string => crypto.randomBytes(32).toString('base64url')

export interface AccessClaims { userId: string; sid: string }

/** A new access token for this sign-in, and when it stops working */
export async function signAccess(c: AccessClaims, secret?: string, now = Date.now()): Promise<{ token: string; expiresAt: string }> {
  const exp = Math.floor(now / 1000) + ACCESS_TTL_S
  const token = await new SignJWT({ sid: c.sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(c.userId).setIssuer(ISSUER).setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(now / 1000)).setExpirationTime(exp)
    .sign(accessKey(secret))
  return { token, expiresAt: new Date(exp * 1000).toISOString() }
}

/** Why an access token was refused: the app refreshes on 'token_expired', and signs in again on the rest */
export class TokenError extends Error {
  constructor(public code: 'token_missing' | 'token_expired' | 'token_invalid') { super(code) }
}

export async function verifyAccess(token: string, secret?: string): Promise<AccessClaims> {
  const check = (key?: string) => jwtVerify(token, accessKey(key), { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] })
  try {
    const { payload } = await check(secret).catch(e => {
      const old = secrets()[1]
      if (secret || !old || !(e instanceof joseErrors.JWSSignatureVerificationFailed)) throw e
      return check(old)
    })
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') throw new TokenError('token_invalid')
    return { userId: payload.sub, sid: payload.sid }
  } catch (e) {
    if (e instanceof TokenError) throw e
    if (e instanceof joseErrors.JWTExpired) throw new TokenError('token_expired')
    throw new TokenError('token_invalid')
  }
}

let ready: Promise<void> | null = null
export function ensureAppSessionsSchema(): Promise<void> {
  ready ??= (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS app_sessions (
        id TEXT PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        platform TEXT,
        device_name TEXT,
        app_version TEXT,
        refresh_hash TEXT NOT NULL,
        prev_refresh_hash TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        refreshed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        revoked_at TIMESTAMPTZ,
        revoke_reason TEXT
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS app_sessions_refresh_idx ON app_sessions (refresh_hash)`
    await sql`CREATE INDEX IF NOT EXISTS app_sessions_prev_idx ON app_sessions (prev_refresh_hash) WHERE prev_refresh_hash IS NOT NULL`
    await sql`CREATE INDEX IF NOT EXISTS app_sessions_user_idx ON app_sessions (user_id)`
  })().catch(e => { ready = null; throw e })
  return ready
}

export interface Device { platform?: string | null; deviceName?: string | null; appVersion?: string | null; userAgent?: string | null }

export interface Tokens { accessToken: string; accessExpiresAt: string; refreshToken: string }

/** A new app sign-in for this account: a device place (user_sessions) and its tokens */
export async function issueSession(userId: string, device: Device = {}): Promise<Tokens & { sid: string }> {
  await ensureAppSessionsSchema()
  const agent = [`ShortcutApp/${device.appVersion ?? '?'}`, device.platform, device.deviceName].filter(Boolean).join(' ').slice(0, 300)
  const sid = await startSession(userId, agent)
  if (!sid) throw Object.assign(new Error('Could not sign in right now. Try again.'), { status: 503, code: 'unavailable' })
  const refreshToken = newRefreshToken()
  await sql`
    INSERT INTO app_sessions (id, user_id, platform, device_name, app_version, refresh_hash)
    VALUES (${sid}, ${userId}, ${device.platform?.slice(0, 20) ?? null}, ${device.deviceName?.slice(0, 120) ?? null},
      ${device.appVersion?.slice(0, 40) ?? null}, ${hashToken(refreshToken)})`
  const access = await signAccess({ userId, sid })
  return { sid, accessToken: access.token, accessExpiresAt: access.expiresAt, refreshToken }
}

export class RefreshError extends Error {
  constructor(public code: 'refresh_invalid' | 'refresh_reused' | 'signed_out') { super(code) }
}

/**
 * New tokens for a refresh token. The token is swapped for a new one (the old one stops working). An old one coming
 * back means it was copied: the sign-in is ended for everyone holding it.
 */
export async function refreshSession(refreshToken: string): Promise<Tokens & { userId: string; sid: string }> {
  await ensureAppSessionsSchema()
  const hash = hashToken(refreshToken)
  const [row] = await sql<{ id: string; user_id: string; revoked_at: Date | null; refreshed_at: Date }[]>`
    SELECT id, user_id, revoked_at, refreshed_at FROM app_sessions WHERE refresh_hash = ${hash}`
  if (!row) {
    const [reused] = await sql<{ id: string }[]>`SELECT id FROM app_sessions WHERE prev_refresh_hash = ${hash} AND revoked_at IS NULL`
    if (reused) {
      await revokeSession(reused.id, 'refresh_reused')
      throw new RefreshError('refresh_reused')
    }
    throw new RefreshError('refresh_invalid')
  }
  if (row.revoked_at) throw new RefreshError('signed_out')
  // Pushed out by a newer sign-in past the plan's devices, or signed out everywhere by Shortcut's admin
  if (!(await isCurrentSession(row.user_id, row.id))) {
    await sql`UPDATE app_sessions SET revoked_at = now(), revoke_reason = 'replaced' WHERE id = ${row.id} AND revoked_at IS NULL`
    throw new RefreshError('signed_out')
  }
  if (Date.now() - new Date(row.refreshed_at).getTime() > REFRESH_IDLE_DAYS * 86_400_000) {
    await revokeSession(row.id, 'idle')
    throw new RefreshError('signed_out')
  }
  const next = newRefreshToken()
  // (only if it is still the current token: two refreshes racing, the second fails instead of forking the sign-in)
  const swapped = await sql`
    UPDATE app_sessions SET prev_refresh_hash = refresh_hash, refresh_hash = ${hashToken(next)}, refreshed_at = now()
    WHERE id = ${row.id} AND refresh_hash = ${hash} AND revoked_at IS NULL RETURNING id`
  if (!swapped.length) throw new RefreshError('refresh_invalid')
  const access = await signAccess({ userId: row.user_id, sid: row.id })
  return { userId: row.user_id, sid: row.id, accessToken: access.token, accessExpiresAt: access.expiresAt, refreshToken: next }
}

/** Ends an app sign-in: its tokens stop working and its device place is free (user_sessions) */
export async function revokeSession(sid: string, reason: string): Promise<void> {
  await ensureAppSessionsSchema()
  await sql`UPDATE app_sessions SET revoked_at = now(), revoke_reason = ${reason} WHERE id = ${sid} AND revoked_at IS NULL`
  await endSession(sid)
}
