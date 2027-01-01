import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { SignJWT } from 'jose'

// The phone app's tokens (tokens.ts). The token maths runs anywhere; sessions need Postgres (QA):
//   DATABASE_URL=… AUTH_SECRET=… npx tsx --test src/modules/appApi/tokens.test.ts
const HAS_DB = !!process.env.DATABASE_URL && !!process.env.AUTH_SECRET
const db = { skip: HAS_DB ? false : 'DATABASE_URL / AUTH_SECRET not set' }
const SECRET = 'test-secret-not-a-real-one-0123456789'

test('an access token says which account and sign-in, and only for an hour', async () => {
  const { signAccess, verifyAccess, ACCESS_TTL_S } = await import('./tokens')
  const now = Date.now()
  const t = await signAccess({ userId: 'u-1', sid: 's-1' }, SECRET, now)
  assert.deepEqual(await verifyAccess(t.token, SECRET), { userId: 'u-1', sid: 's-1' })
  assert.equal(new Date(t.expiresAt).getTime(), Math.floor(now / 1000) * 1000 + ACCESS_TTL_S * 1000)
})

test('expired, tampered, foreign or website-style tokens are refused with the right code', async () => {
  const { signAccess, verifyAccess, TokenError } = await import('./tokens')
  const old = await signAccess({ userId: 'u-1', sid: 's-1' }, SECRET, Date.now() - 2 * 3600_000)
  await assert.rejects(verifyAccess(old.token, SECRET), (e: unknown) => e instanceof TokenError && e.code === 'token_expired')
  const good = await signAccess({ userId: 'u-1', sid: 's-1' }, SECRET)
  const [h, p, s] = good.token.split('.')
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), sub: 'someone-else' })).toString('base64url')
  await assert.rejects(verifyAccess(`${h}.${forged}.${s}`, SECRET), (e: unknown) => e instanceof TokenError && e.code === 'token_invalid')
  await assert.rejects(verifyAccess(good.token, 'another-secret-entirely-0123456789'), (e: unknown) => e instanceof TokenError && e.code === 'token_invalid')
  // (signed with the site's secret directly, not the app's derived key: refused)
  const raw = await new SignJWT({ sid: 's-1' }).setProtectedHeader({ alg: 'HS256' }).setSubject('u-1').setIssuer('shortcut')
    .setAudience('shortcut-app').setExpirationTime('1h').sign(new TextEncoder().encode(SECRET))
  await assert.rejects(verifyAccess(raw, SECRET), (e: unknown) => e instanceof TokenError && e.code === 'token_invalid')
  await assert.rejects(verifyAccess('not-a-token', SECRET), (e: unknown) => e instanceof TokenError)
})

// ── Sessions, with a database ────────────────────────────────────────────────

const users: string[] = []
after(async () => {
  if (!HAS_DB) return
  const sql = (await import('@/lib/db')).default
  for (const id of users) await sql`DELETE FROM users WHERE id = ${id}`
  await sql.end({ timeout: 2 })
})

async function newUser(): Promise<string> {
  const sql = (await import('@/lib/db')).default
  const [u] = await sql`INSERT INTO users (email, "emailVerified") VALUES (${`app-token-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`}, now()) RETURNING id`
  users.push(u.id as string)
  return u.id as string
}

/** The last renewal was two minutes ago */
const older = async (sid: string) => { const sql = (await import('@/lib/db')).default; await sql`UPDATE app_sessions SET refreshed_at = now() - interval '2 minutes' WHERE id = ${sid}` }
const req = (token: string) => ({ headers: new Headers({ authorization: `Bearer ${token}` }) })

test('a sign-in works, refreshes to new tokens, and the old refresh token then ends it (copied token)', db, async () => {
  const { issueSession, refreshSession, RefreshError } = await import('./tokens')
  const { requireAppUser, AppAuthError } = await import('./guard')
  const userId = await newUser()
  const s = await issueSession(userId, { platform: 'ios', appVersion: '1.0.0' })
  assert.equal((await requireAppUser(req(s.accessToken))).id, userId)
  const r = await refreshSession(s.refreshToken)
  assert.notEqual(r.refreshToken, s.refreshToken)
  assert.equal((await requireAppUser(req(r.accessToken))).sid, s.sid)
  await older(s.sid)
  // The first refresh token again, though the phone uses the new one: someone copied it → the sign-in ends, for the copy and the real phone
  await assert.rejects(refreshSession(s.refreshToken), (e: unknown) => e instanceof RefreshError && e.code === 'refresh_reused')
  await assert.rejects(refreshSession(r.refreshToken), (e: unknown) => e instanceof RefreshError && e.code === 'signed_out')
  await assert.rejects(requireAppUser(req(r.accessToken)), (e: unknown) => e instanceof AppAuthError && e.code === 'signed_out')
})

const reused = (e: unknown) => (e as { code?: string }).code === 'refresh_reused'

test('the answer to a renewal got lost: the phone asks again with its number, hours later too, and stays signed in', db, async () => {
  const { issueSession, refreshSession } = await import('./tokens')
  const { requireAppUser } = await import('./guard')
  const s = await issueSession(await newUser())
  const lost = await refreshSession(s.refreshToken, 'try-00001'); await older(s.sid)
  const r = await refreshSession(s.refreshToken, 'try-00001')
  assert.equal(r.refreshToken, lost.refreshToken)
  await requireAppUser(req(r.accessToken))
  // (and the next renewal is an ordinary one)
  await requireAppUser(req((await refreshSession(r.refreshToken, 'try-00002')).accessToken))
})

test('an app that sends no number (1.0): the same answer for a minute, until the new one is used', db, async () => {
  const { issueSession, refreshSession } = await import('./tokens')
  const { requireAppUser } = await import('./guard')
  const a = await issueSession(await newUser()), lost = await refreshSession(a.refreshToken)
  assert.equal((await refreshSession(a.refreshToken)).refreshToken, lost.refreshToken)
  await older(a.sid); await assert.rejects(refreshSession(a.refreshToken), reused)
  const b = await issueSession(await newUser())
  await requireAppUser(req((await refreshSession(b.refreshToken)).accessToken))
  await assert.rejects(refreshSession(b.refreshToken), reused)
})

test('sent twice at one moment, or the first arriving after its repeat was used: one and the same answer', db, async () => {
  const { issueSession, refreshSession } = await import('./tokens')
  const { requireAppUser } = await import('./guard')
  const s = await issueSession(await newUser())
  const all = await Promise.all([1, 2, 3, 4, 5].map(() => refreshSession(s.refreshToken, 'try-00001')))
  assert.equal(new Set(all.map(r => r.refreshToken)).size, 1)
  await requireAppUser(req(all[0].accessToken))
  assert.equal((await refreshSession(s.refreshToken, 'try-00001')).refreshToken, all[0].refreshToken)
})

test('a copied token: however it is used first, the real phone’s next renewal ends it for both, and says why', db, async () => {
  const { issueSession, refreshSession } = await import('./tokens')
  const { requireAppUser, AppAuthError } = await import('./guard')
  const ways: [string, (t: string) => Promise<{ accessToken: string }>][] = [
    ['kept quiet, with no number', t => refreshSession(t)],
    ['kept quiet, with its own', t => refreshSession(t, 'thief-0001')],
    ['used', async t => { const r = await refreshSession(t, 'thief-0001'); await requireAppUser(req(r.accessToken)); return r }],
    ['renewed three times before the phone', async t => { let r = await refreshSession(t, 'thief-0001'); for (const n of [2, 3]) r = await refreshSession(r.refreshToken, `thief-000${n}`); return r }],
  ]
  for (const [how, copy] of ways) {
    const s = await issueSession(await newUser()), thief = await copy(s.refreshToken)
    await assert.rejects(refreshSession(s.refreshToken, 'phone-0001'), reused, how)
    await assert.rejects(requireAppUser(req(thief.accessToken)), (e: unknown) => e instanceof AppAuthError && e.code === 'signed_out' && e.reason === 'refresh_reused', how)
  }
  // (an old one used right after the phone's own renewal)
  const s = await issueSession(await newUser()); await refreshSession(s.refreshToken, 'phone-0001')
  await assert.rejects(refreshSession(s.refreshToken, 'thief-0001'), reused)
})

test('a made-up token that names someone’s sign-in ends nothing', db, async () => {
  const { issueSession, refreshSession } = await import('./tokens')
  const s = await issueSession(await newUser()), [a, sid, seal] = s.refreshToken.split('.')
  for (const t of [`${a}x.${sid}.${seal}`, `x.${sid}.${seal}`, `${a}.${sid}`, 'nonsense', `x.${sid}.`]) {
    await assert.rejects(refreshSession(t, 'phone-0001'), (e: unknown) => (e as { code?: string }).code === 'refresh_invalid')
  }
  await refreshSession(s.refreshToken, 'phone-0001')
})

test('the key changed between the renewal and asking again: still the same answer', db, async () => {
  const { issueSession, refreshSession } = await import('./tokens')
  const s = await issueSession(await newUser()), lost = await refreshSession(s.refreshToken, 'try-00001'), was = process.env.AUTH_SECRET
  try {
    process.env.AUTH_SECRET_OLD = was; process.env.AUTH_SECRET = 'a-new-secret-0123456789abcdef-xyz'
    assert.equal((await refreshSession(s.refreshToken, 'try-00001')).refreshToken, lost.refreshToken)
  } finally { process.env.AUTH_SECRET = was; delete process.env.AUTH_SECRET_OLD }
})

test('sign out ends the tokens and frees the device place', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { issueSession, refreshSession, revokeSession, RefreshError } = await import('./tokens')
  const { requireAppUser, AppAuthError } = await import('./guard')
  const userId = await newUser()
  const s = await issueSession(userId)
  await revokeSession(s.sid, 'signed_out')
  await assert.rejects(requireAppUser(req(s.accessToken)), (e: unknown) => e instanceof AppAuthError && e.code === 'signed_out')
  await assert.rejects(refreshSession(s.refreshToken), (e: unknown) => e instanceof RefreshError && e.code === 'signed_out')
  const [row] = await sql`SELECT ended_at IS NOT NULL AS ended, end_reason FROM user_sessions WHERE id = ${s.sid}`
  assert.deepEqual({ ended: row.ended, reason: row.end_reason }, { ended: true, reason: 'signed_out' })
})

test('the plan’s device limit counts the app and the website together (no plan: 1 device)', db, async () => {
  const { issueSession, refreshSession, RefreshError } = await import('./tokens')
  const { requireAppUser, AppAuthError } = await import('./guard')
  const { startSession } = await import('@/modules/auth/devices')
  const userId = await newUser()
  const phone = await issueSession(userId, { platform: 'android' })
  // A website sign-in on the one device the account has: the phone is signed out
  await startSession(userId, 'Mozilla/5.0 test browser')
  // (a device's "still signed in" is trusted for 10 s, devices.ts CHECK_TTL_MS: the phone finds out after that)
  await new Promise(r => setTimeout(r, 10_500))
  await assert.rejects(requireAppUser(req(phone.accessToken)), (e: unknown) => e instanceof AppAuthError && e.code === 'signed_out' && e.reason === 'limit')
  await assert.rejects(refreshSession(phone.refreshToken), (e: unknown) => e instanceof RefreshError && e.code === 'signed_out' && e.reason === 'limit')
})

test('a deleted or blocked account is refused even with a good token', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { issueSession } = await import('./tokens')
  const { requireAppUser, AppAuthError } = await import('./guard')
  const { ensureDeletionSchema } = await import('@/server/services/accountDeletion')
  await ensureDeletionSchema()
  const gone = await newUser(), blocked = await newUser()
  const a = await issueSession(gone), b = await issueSession(blocked)
  await sql`UPDATE users SET deleted_at = now() WHERE id = ${gone}`
  await sql`UPDATE users SET blocked_at = now() WHERE id = ${blocked}`
  await assert.rejects(requireAppUser(req(a.accessToken)), (e: unknown) => e instanceof AppAuthError && e.code === 'account_deleted')
  await assert.rejects(requireAppUser(req(b.accessToken)), (e: unknown) => e instanceof AppAuthError && e.code === 'account_blocked')
})
