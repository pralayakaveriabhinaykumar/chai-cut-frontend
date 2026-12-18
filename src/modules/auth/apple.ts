import { createHash } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import sql from '@/lib/db'

/**
 * Sign in with Apple, from the iPhone app (user, 17 Dec 2026; App Store rule 4.8: an app with Google
 * sign-in must offer Sign in with Apple too). The app asks iOS itself (the native sheet, Face ID) and
 * sends Apple's signed answer — the identity token — here (auth.ts, the 'apple' sign-in):
 *   1. the token is checked: signed by Apple, for our app (APPLE_BUNDLE_IDS), not expired, and carrying
 *      the one-time nonce this sign-in started with (so a token can't be used twice)
 *   2. the person is found by their Apple id (accounts, provider 'apple'), else by the email Apple gives
 *      (the same email is the same Shortcut account, as with Google), else a new account is made
 * Apple's email may be a private relay address (…@privaterelay.appleid.com): it is the account's email then.
 */

const APPLE_ISSUER = 'https://appleid.apple.com'
const appleKeys = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'))

/** The app ids Apple's tokens may be for: the iPhone app's bundle id (and any other set in APPLE_BUNDLE_IDS) */
export function appleAudiences(env: Record<string, string | undefined> = process.env): string[] {
  const list = (env.APPLE_BUNDLE_IDS ?? 'app.shortcut.mobile').split(',').map(s => s.trim()).filter(Boolean)
  return list.length ? list : ['app.shortcut.mobile']
}

/** What iOS is given as the nonce: the SHA-256 of the one the page made (Apple puts this in the token) */
export const hashNonce = (raw: string): string => createHash('sha256').update(raw).digest('hex')

export interface AppleIdentity {
  /** Apple's id for this person and app team: stays the same even if they hide or change the email */
  sub: string
  email: string | null
  emailVerified: boolean
}

/** Why a token was refused (the sign-in fails quietly; the reason goes to the server log) */
export class AppleTokenError extends Error {}

/**
 * The checks on a token's claims once its signature is good: Apple's own claim names, the nonce. Kept apart
 * from the signature check so they are tested on their own (apple.test.ts).
 */
export function identityFromClaims(payload: JWTPayload & { nonce?: unknown; email?: unknown; email_verified?: unknown }, rawNonce: string): AppleIdentity {
  if (typeof payload.sub !== 'string' || !payload.sub) throw new AppleTokenError('no subject')
  if (!rawNonce || typeof payload.nonce !== 'string' || payload.nonce !== hashNonce(rawNonce)) throw new AppleTokenError('nonce does not match')
  const email = typeof payload.email === 'string' && payload.email.includes('@') ? payload.email.toLowerCase().trim() : null
  // (Apple sends email_verified as true or as the string "true")
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true'
  return { sub: payload.sub, email, emailVerified }
}

/** Checks Apple's identity token (signature, issuer, our app, expiry, nonce) and says who it is */
export async function verifyAppleToken(identityToken: string, rawNonce: string): Promise<AppleIdentity> {
  let payload: JWTPayload
  try {
    ({ payload } = await jwtVerify(identityToken, appleKeys, { issuer: APPLE_ISSUER, audience: appleAudiences(), algorithms: ['RS256'] }))
  } catch (e) {
    throw new AppleTokenError(`token refused: ${(e as Error).message}`)
  }
  return identityFromClaims(payload, rawNonce)
}

/** A name from what the app passes on (Apple gives it only the first time): "Given Family", or nothing */
export function nameFrom(given: unknown, family: unknown): string | null {
  const parts = [given, family].filter((p): p is string => typeof p === 'string' && !!p.trim()).map(p => p.trim())
  return parts.length ? parts.join(' ').slice(0, 120) : null
}

export interface AppleUser { id: string; email: string; name: string | null; image: string | null; created: boolean }

/**
 * The Shortcut account for this Apple id: already linked; or the account with Apple's (confirmed) email,
 * linked now; or a new one. Null when there is nothing to go on (no link and no email).
 */
export async function userForApple(who: AppleIdentity, name: string | null): Promise<AppleUser | null> {
  const [linked] = await sql`
    SELECT u.id, u.email, u.name, u.image FROM accounts a JOIN users u ON u.id = a."userId"
    WHERE a.provider = 'apple' AND a."providerAccountId" = ${who.sub}
  `
  if (linked) return { ...row(linked), created: false }
  if (!who.email || !who.emailVerified) return null
  const email = who.email
  let created = false
  let [user] = await sql`SELECT id, email, name, image, "emailVerified" FROM users WHERE email = ${email}`
  if (user) {
    // An account started with this email but never confirmed (a password chosen, its code never entered):
    // that password may not be this person's, so it goes — Apple has confirmed the email (as auth.ts does for Google)
    if (!user.emailVerified) {
      await sql`UPDATE users SET password_hash = NULL, "emailVerified" = now() WHERE id = ${user.id as string}`
      await sql`DELETE FROM verification_otps WHERE email = ${email} AND purpose = 'signup'`
    }
  } else {
    ;[user] = await sql`
      INSERT INTO users (name, email, "emailVerified") VALUES (${name}, ${email}, now())
      ON CONFLICT (email) DO UPDATE SET "emailVerified" = COALESCE(users."emailVerified", now())
      RETURNING id, email, name, image
    `
    created = true
  }
  await sql`
    INSERT INTO accounts ("userId", type, provider, "providerAccountId")
    VALUES (${user.id as string}, 'oidc', 'apple', ${who.sub})
    ON CONFLICT (provider, "providerAccountId") DO NOTHING
  `
  return { ...row(user), created }
}

function row(u: Record<string, unknown>): Omit<AppleUser, 'created'> {
  // (image: the profile photo's address, as auth.ts makes it for a password sign-in)
  const photo = u.image as string | null
  return {
    id: u.id as string, email: u.email as string, name: (u.name as string | null) ?? null,
    image: photo?.startsWith('avatars/') ? `/api/account/photo?v=${photo.split('/').pop()!.slice(0, 8)}` : null,
  }
}
