import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPair, SignJWT, jwtVerify, exportJWK, createLocalJWKSet } from 'jose'

// Continue with Google in the phone app (modules/auth/google.ts). Claim checks run anywhere; accounts need Postgres:
//   DATABASE_URL=… npx tsx --test src/modules/auth/google.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const db = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

test('only a confirmed email is accepted; the email is kept lower-case', async () => {
  const { identityFromGoogleClaims, GoogleTokenError } = await import('./google')
  assert.deepEqual(identityFromGoogleClaims({ sub: 'g-1', email: 'Ana@Gmail.com', email_verified: true, name: ' Ana Rao ' }), { sub: 'g-1', email: 'ana@gmail.com', name: 'Ana Rao' })
  assert.equal(identityFromGoogleClaims({ sub: 'g-1', email: 'a@b.co', email_verified: 'true' }).name, null)
  assert.throws(() => identityFromGoogleClaims({ sub: 'g-1', email: 'a@b.co', email_verified: false }), GoogleTokenError)
  assert.throws(() => identityFromGoogleClaims({ sub: 'g-1' }), GoogleTokenError)
  assert.throws(() => identityFromGoogleClaims({ email: 'a@b.co', email_verified: true }), GoogleTokenError)
})

test('tokens are only for our OAuth clients: the apps’ and the website’s', async () => {
  const { googleAudiences } = await import('./google')
  assert.deepEqual(googleAudiences({ AUTH_GOOGLE_APP_CLIENT_IDS: 'ios-1.apps.googleusercontent.com, android-1.apps.googleusercontent.com', AUTH_GOOGLE_ID: 'web-1.apps.googleusercontent.com' }),
    ['ios-1.apps.googleusercontent.com', 'android-1.apps.googleusercontent.com', 'web-1.apps.googleusercontent.com'])
  assert.deepEqual(googleAudiences({}), [])
})

test('the signature rules: Google’s issuers and our audience pass, anything else fails', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' }] })
  const sign = (aud: string, iss: string) => new SignJWT({ email: 'a@b.co', email_verified: true }).setProtectedHeader({ alg: 'RS256', kid: 'k' })
    .setSubject('g-1').setIssuer(iss).setAudience(aud).setExpirationTime('5m').sign(privateKey)
  const opts = { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: ['our-app'], algorithms: ['RS256'] }
  assert.equal((await jwtVerify(await sign('our-app', 'https://accounts.google.com'), keys, opts)).payload.sub, 'g-1')
  assert.equal((await jwtVerify(await sign('our-app', 'accounts.google.com'), keys, opts)).payload.sub, 'g-1')
  await assert.rejects(jwtVerify(await sign('another-app', 'https://accounts.google.com'), keys, opts))
  await assert.rejects(jwtVerify(await sign('our-app', 'https://evil.example'), keys, opts))
})

const made: string[] = []
const subs: string[] = []
after(async () => {
  if (!HAS_DB) return
  const sql = (await import('@/lib/db')).default
  for (const s of subs) await sql`DELETE FROM accounts WHERE provider = 'google' AND "providerAccountId" = ${s}`
  for (const id of made) await sql`DELETE FROM users WHERE id = ${id}`
  await sql.end({ timeout: 2 })
})

test('first Google sign-in makes the account (created), the next finds it by Google id', db, async () => {
  const { userForGoogle } = await import('./google')
  const sub = `test-g-${Date.now()}`; subs.push(sub)
  const email = `google-app-${Date.now()}@example.com`
  const first = await userForGoogle({ sub, email, name: 'Ana Rao' })
  made.push(first.id)
  assert.equal(first.created, true)
  assert.equal(first.name, 'Ana Rao')
  const again = await userForGoogle({ sub, email, name: null })
  assert.deepEqual({ id: again.id, created: again.created }, { id: first.id, created: false })
})

test('the same email as a website account is that account; an unconfirmed one loses its password', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { userForGoogle } = await import('./google')
  const email = `google-same-${Date.now()}@example.com`
  const [u] = await sql`INSERT INTO users (email, password_hash) VALUES (${email}, 'unconfirmed-hash') RETURNING id`
  made.push(u.id as string)
  const sub = `test-g-same-${Date.now()}`; subs.push(sub)
  const got = await userForGoogle({ sub, email, name: null })
  assert.deepEqual({ id: got.id, created: got.created }, { id: u.id, created: false })
  const [after] = await sql`SELECT password_hash, "emailVerified" IS NOT NULL AS verified FROM users WHERE id = ${u.id as string}`
  assert.deepEqual({ pw: after.password_hash, verified: after.verified }, { pw: null, verified: true })
})
