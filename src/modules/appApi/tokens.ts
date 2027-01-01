import crypto from 'node:crypto'
import { SignJWT, jwtVerify, errors as joseErrors } from 'jose'
import sql from '@/lib/db'
import { secrets } from '@/modules/auth/secrets'
import { endReason, endSession, isCurrentSession, startSession } from '@/modules/auth/devices'

/**
 * The phone app's sign-in (plan stage 1). The website keeps its session in a cookie; the app gets two tokens instead:
 *   - an ACCESS token: short-lived (ACCESS_TTL_S), sent as "Authorization: Bearer …" with every request. It names the
 *     account and the sign-in (sid). Signed with a key derived from AUTH_SECRET, so only this backend can make one.
 *   - a REFRESH token: long-lived, kept in the phone's secure storage, used only to get new tokens. It changes every
 *     time it is used; only its SHA-256 is stored. The answer may never reach the phone, so the same old token asked
 *     with again gets the SAME new one, until the new one has been used. An old one coming back after that was copied:
 *     the whole sign-in is ended.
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

/** An old refresh token still gets the same answer this long after the renewal: the first request may arrive after its repeat */
const LATE_MS = 60_000
/** prev_refresh_hash once the token after it has been used: that old one coming back is a copy */
const USED = 'used:'

function accessKey(secret: string | undefined = secrets()[0]): Uint8Array {
  if (!secret) throw new Error('AUTH_SECRET is not set')
  // (a key of its own, derived from the site's secret: an app token can never pass as a website cookie or the reverse)
  return new Uint8Array(crypto.hkdfSync('sha256', secret, 'shortcut-app', 'app-access-token-v1', 32))
}

export const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex')
const newRefreshToken = (): string => crypto.randomBytes(32).toString('base64url')
/** The refresh token after this one: always the same, and only this server can work it out */
const nextToken = (token: string, secret: string): string =>
  crypto.createHmac('sha256', Buffer.from(crypto.hkdfSync('sha256', secret, 'shortcut-app', 'app-refresh-token-v1', 32))).update(token).digest('base64url')
const genOf = (hash: string): string => hash.slice(0, 16)

/** gen: which refresh token it came with (after a renewal) */
export interface AccessClaims { userId: string; sid: string; gen?: string }

/** A new access token for this sign-in, and when it stops working */
export async function signAccess(c: AccessClaims, secret?: string, now = Date.now()): Promise<{ token: string; expiresAt: string }> {
  const exp = Math.floor(now / 1000) + ACCESS_TTL_S
  const token = await new SignJWT({ sid: c.sid, ...(c.gen && { gen: c.gen }) })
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
    return { userId: payload.sub, sid: payload.sid, ...(typeof payload.gen === 'string' && { gen: payload.gen }) }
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
  constructor(public code: 'refresh_invalid' | 'refresh_reused' | 'signed_out', public reason?: string) { super(code) }
}

const arrived = new Map<string, string>()
/** The phone uses what its last renewal gave it: the refresh token before it is no longer answered */
export async function renewalArrived(c: AccessClaims): Promise<void> {
  if (!c.gen || arrived.get(c.sid) === c.gen) return
  await sql`
    UPDATE app_sessions SET prev_refresh_hash = ${USED} || prev_refresh_hash
    WHERE id = ${c.sid} AND left(refresh_hash, 16) = ${c.gen} AND prev_refresh_hash NOT LIKE ${USED + '%'}`
  if (arrived.size > 10_000) arrived.clear()
  arrived.set(c.sid, c.gen)
}

/**
 * New tokens for a refresh token. The token is swapped for a new one; asked with again because the answer got lost, it
 * gives the same new one. An old one coming back after the new one was used means it was copied: the sign-in is ended
 * for everyone holding it.
 */
export async function refreshSession(refreshToken: string): Promise<Tokens & { userId: string; sid: string }> {
  await ensureAppSessionsSchema()
  const hash = hashToken(refreshToken)
  const find = async () => (await sql<{ id: string; user_id: string; refresh_hash: string; prev_refresh_hash: string | null; revoked_at: Date | null; refreshed_at: Date }[]>`
    SELECT id, user_id, refresh_hash, prev_refresh_hash, revoked_at, refreshed_at FROM app_sessions
    WHERE refresh_hash = ${hash} OR prev_refresh_hash IN (${hash}, ${USED + hash})`)[0]
  let row = await find()
  if (!row) throw new RefreshError('refresh_invalid')
  if (row.revoked_at) throw new RefreshError('signed_out', await endReason(row.id))
  // Pushed out by a newer sign-in past the plan's devices, or signed out everywhere by Shortcut's admin
  if (!(await isCurrentSession(row.user_id, row.id))) {
    await sql`UPDATE app_sessions SET revoked_at = now(), revoke_reason = 'replaced' WHERE id = ${row.id} AND revoked_at IS NULL`
    throw new RefreshError('signed_out', await endReason(row.id))
  }
  const age = Date.now() - new Date(row.refreshed_at).getTime()
  if (age > REFRESH_IDLE_DAYS * 86_400_000) {
    await revokeSession(row.id, 'idle')
    throw new RefreshError('signed_out')
  }
  let next: string | undefined
  if (row.refresh_hash === hash) {
    next = nextToken(refreshToken, secrets()[0])
    // (only if it is still the current token)
    const swapped = await sql`
      UPDATE app_sessions SET prev_refresh_hash = refresh_hash, refresh_hash = ${hashToken(next)}, refreshed_at = now()
      WHERE id = ${row.id} AND refresh_hash = ${hash} AND revoked_at IS NULL RETURNING id`
    // (the same token sent twice at one moment: this one is answered as the repeat it is)
    if (!swapped.length) { next = undefined; row = await find() }
  }
  if (!row || row.revoked_at) throw new RefreshError('signed_out')
  if (!next) {
    if (row.prev_refresh_hash === hash || Date.now() - new Date(row.refreshed_at).getTime() < LATE_MS) {
      // (made with the key before the last change of keys, perhaps)
      next = secrets().map(k => nextToken(refreshToken, k)).find(t => hashToken(t) === row.refresh_hash)
    }
    if (!next) {
      await revokeSession(row.id, 'refresh_reused')
      throw new RefreshError('refresh_reused')
    }
  }
  const access = await signAccess({ userId: row.user_id, sid: row.id, gen: genOf(hashToken(next)) })
  return { userId: row.user_id, sid: row.id, accessToken: access.token, accessExpiresAt: access.expiresAt, refreshToken: next }
}

/** Ends an app sign-in: its tokens stop working and its device place is free (user_sessions) */
export async function revokeSession(sid: string, reason: string): Promise<void> {
  await ensureAppSessionsSchema()
  await sql`UPDATE app_sessions SET revoked_at = now(), revoke_reason = ${reason} WHERE id = ${sid} AND revoked_at IS NULL`
  await endSession(sid)
}
