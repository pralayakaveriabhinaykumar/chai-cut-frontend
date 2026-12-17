import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPair, SignJWT, jwtVerify, exportJWK, createLocalJWKSet } from 'jose'

// Sign in with Apple (modules/auth/apple.ts). The claim checks run anywhere; the account part needs Postgres:
//   DATABASE_URL=… npx tsx --test src/modules/auth/apple.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const dbOpts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

test('the nonce in the token must be the SHA-256 of the one this sign-in made', async () => {
  const { hashNonce, identityFromClaims, AppleTokenError } = await import('./apple')
  const raw = 'n-1234567890'
  const good = identityFromClaims({ sub: 'apple.001', nonce: hashNonce(raw), email: 'Ana@Example.com', email_verified: 'true' }, raw)
  assert.deepEqual(good, { sub: 'apple.001', email: 'ana@example.com', emailVerified: true })
  assert.throws(() => identityFromClaims({ sub: 'apple.001', nonce: hashNonce(raw) }, 'another'), AppleTokenError)
  assert.throws(() => identityFromClaims({ sub: 'apple.001', nonce: raw }, raw), AppleTokenError)
  assert.throws(() => identityFromClaims({ sub: 'apple.001' }, raw), AppleTokenError)
  assert.throws(() => identityFromClaims({ nonce: hashNonce(raw) }, raw), AppleTokenError)
})

test('a hidden or missing email is kept as no email; email_verified as a boolean or "true"', async () => {
  const { hashNonce, identityFromClaims } = await import('./apple')
  const n = hashNonce('x')
  assert.equal(identityFromClaims({ sub: 's', nonce: n }, 'x').email, null)
  assert.equal(identityFromClaims({ sub: 's', nonce: n, email: 'abc@privaterelay.appleid.com', email_verified: true }, 'x').emailVerified, true)
  assert.equal(identityFromClaims({ sub: 's', nonce: n, email: 'a@b.c', email_verified: 'false' }, 'x').emailVerified, false)
})

test('tokens are only for the iPhone app (or the ids in APPLE_BUNDLE_IDS)', async () => {
  const { appleAudiences } = await import('./apple')
  assert.deepEqual(appleAudiences({}), ['app.shortcut.mobile'])
  assert.deepEqual(appleAudiences({ APPLE_BUNDLE_IDS: 'app.shortcut.mobile, in.shortcutapp.proedit' }), ['app.shortcut.mobile', 'in.shortcutapp.proedit'])
  assert.deepEqual(appleAudiences({ APPLE_BUNDLE_IDS: ' , ' }), ['app.shortcut.mobile'])
})

test('the same signature rules as verifyAppleToken: right issuer and app pass, others fail', async () => {
  // (verifyAppleToken uses Apple's published keys; here a key of our own stands in for Apple's)
  const { appleAudiences } = await import('./apple')
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }] })
  const sign = (aud: string, iss = 'https://appleid.apple.com') => new SignJWT({ nonce: 'h' }).setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject('apple.001').setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime('5m').sign(privateKey)
  const opts = { issuer: 'https://appleid.apple.com', audience: appleAudiences({}), algorithms: ['RS256'] }
  assert.equal((await jwtVerify(await sign('app.shortcut.mobile'), keys, opts)).payload.sub, 'apple.001')
  await assert.rejects(jwtVerify(await sign('com.other.app'), keys, opts))
  await assert.rejects(jwtVerify(await sign('app.shortcut.mobile', 'https://evil.example'), keys, opts))
})

test('a name only when Apple gave one', async () => {
  const { nameFrom } = await import('./apple')
  assert.equal(nameFrom('Ana', 'Rao'), 'Ana Rao')
  assert.equal(nameFrom(' Ana ', null), 'Ana')
  assert.equal(nameFrom(undefined, ''), null)
})

// ── With a database ──────────────────────────────────────────────────────────

const made: string[] = []
const subs: string[] = []
after(async () => {
  if (!HAS_DB) return
  const sql = (await import('@/lib/db')).default
  for (const s of subs) await sql`DELETE FROM accounts WHERE provider = 'apple' AND "providerAccountId" = ${s}`
  for (const id of made) await sql`DELETE FROM users WHERE id = ${id}`
  await sql.end({ timeout: 2 })
})

test('first sign-in makes the account; the next finds it by the Apple id, even without an email', dbOpts, async () => {
  const { userForApple } = await import('./apple')
  const sub = `test.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`; subs.push(sub)
  const email = `apple-test-${Date.now()}@example.com`
  const first = await userForApple({ sub, email, emailVerified: true }, 'Ana Rao')
  assert.ok(first); made.push(first.id)
  assert.equal(first.email, email)
  assert.equal(first.name, 'Ana Rao')
  const again = await userForApple({ sub, email: null, emailVerified: false }, null)
  assert.equal(again?.id, first.id)
})

test('an existing account with the same confirmed email is the same account', dbOpts, async () => {
  const sql = (await import('@/lib/db')).default
  const { userForApple } = await import('./apple')
  const email = `apple-same-${Date.now()}@example.com`
  const [u] = await sql`INSERT INTO users (email, "emailVerified", password_hash) VALUES (${email}, now(), 'x') RETURNING id`
  made.push(u.id as string)
  const sub = `test.same.${Date.now()}`; subs.push(sub)
  const got = await userForApple({ sub, email, emailVerified: true }, null)
  assert.equal(got?.id, u.id)
  // (a confirmed account keeps its password)
  const [after] = await sql`SELECT password_hash FROM users WHERE id = ${u.id as string}`
  assert.equal(after.password_hash, 'x')
})

test('no link and no confirmed email: nobody', dbOpts, async () => {
  const { userForApple } = await import('./apple')
  assert.equal(await userForApple({ sub: `test.none.${Date.now()}`, email: 'x@example.com', emailVerified: false }, null), null)
  assert.equal(await userForApple({ sub: `test.none2.${Date.now()}`, email: null, emailVerified: false }, null), null)
})
