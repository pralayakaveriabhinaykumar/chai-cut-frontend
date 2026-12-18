import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import sql from '@/lib/db'

/**
 * "Continue with Google" in the phone app (plan stage 1). The app uses Google's own sign-in on the phone and sends
 * Google's signed ID token here (/api/app/v1/auth/google). The token is checked (signed by Google, for one of our
 * OAuth clients, not expired, a confirmed email) and the account found the same way as the website's Google sign-in
 * (auth.ts): by the Google id, else by the email (the same email is the same Shortcut account), else a new account.
 */

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

/**
 * The OAuth clients Google's tokens may be for: the phone apps' own (AUTH_GOOGLE_APP_CLIENT_IDS, iOS and Android, from
 * Google Cloud) and the website's (AUTH_GOOGLE_ID: Android's sign-in issues tokens for the web client id).
 */
export function googleAudiences(env: Record<string, string | undefined> = process.env): string[] {
  return [...(env.AUTH_GOOGLE_APP_CLIENT_IDS ?? '').split(','), env.AUTH_GOOGLE_ID ?? '']
    .map(s => s.trim()).filter(Boolean)
}

export interface GoogleIdentity { sub: string; email: string; name: string | null }

export class GoogleTokenError extends Error {}

/** The checks on a token's claims once its signature is good (tested on their own, google.test.ts) */
export function identityFromGoogleClaims(p: JWTPayload & { email?: unknown; email_verified?: unknown; name?: unknown }): GoogleIdentity {
  if (typeof p.sub !== 'string' || !p.sub) throw new GoogleTokenError('no subject')
  const email = typeof p.email === 'string' && p.email.includes('@') ? p.email.toLowerCase().trim() : null
  // (only a confirmed email: auth.ts refuses an unconfirmed one too)
  if (!email || !(p.email_verified === true || p.email_verified === 'true')) throw new GoogleTokenError('no confirmed email')
  const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 120) : null
  return { sub: p.sub, email, name }
}

export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity> {
  const audience = googleAudiences()
  if (!audience.length) throw new GoogleTokenError('Google sign-in is not set up')
  let payload: JWTPayload
  try {
    ({ payload } = await jwtVerify(idToken, googleKeys, { issuer: GOOGLE_ISSUERS, audience, algorithms: ['RS256'] }))
  } catch (e) {
    throw new GoogleTokenError(`token refused: ${(e as Error).message}`)
  }
  return identityFromGoogleClaims(payload)
}

export interface GoogleUser { id: string; email: string; name: string | null; image: string | null; created: boolean }

/** The Shortcut account for this Google id: linked already, or the one with its email (linked now), or a new one */
export async function userForGoogle(who: GoogleIdentity): Promise<GoogleUser> {
  const [linked] = await sql`
    SELECT u.id, u.email, u.name, u.image FROM accounts a JOIN users u ON u.id = a."userId"
    WHERE a.provider = 'google' AND a."providerAccountId" = ${who.sub}`
  if (linked) return { ...row(linked), created: false }
  let created = false
  let [user] = await sql`SELECT id, email, name, image, "emailVerified" FROM users WHERE email = ${who.email}`
  if (user) {
    // An account started with this email but never confirmed: that password may not be this person's (as auth.ts)
    if (!user.emailVerified) {
      await sql`UPDATE users SET password_hash = NULL, "emailVerified" = now() WHERE id = ${user.id as string}`
      await sql`DELETE FROM verification_otps WHERE email = ${who.email} AND purpose = 'signup'`
    }
  } else {
    ;[user] = await sql`
      INSERT INTO users (name, email, "emailVerified") VALUES (${who.name}, ${who.email}, now())
      ON CONFLICT (email) DO UPDATE SET "emailVerified" = COALESCE(users."emailVerified", now())
      RETURNING id, email, name, image`
    created = true
  }
  await sql`
    INSERT INTO accounts ("userId", type, provider, "providerAccountId")
    VALUES (${user.id as string}, 'oidc', 'google', ${who.sub})
    ON CONFLICT (provider, "providerAccountId") DO NOTHING`
  return { ...row(user), created }
}

function row(u: Record<string, unknown>) {
  const photo = u.image as string | null
  return {
    id: u.id as string, email: u.email as string, name: (u.name as string | null) ?? null,
    image: photo?.startsWith('avatars/') ? `/api/account/photo?v=${photo.split('/').pop()!.slice(0, 8)}` : null,
  }
}
