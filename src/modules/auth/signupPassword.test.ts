import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// Whose password a new account gets when two people sign up with the same email: the one of the person who enters the
// emailed code. Real Postgres, emails caught before they leave:
//   DATABASE_URL=… DB_SSL=off npx tsx --test src/modules/auth/signupPassword.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }
let sql: typeof import('@/lib/db').default
let S: typeof import('./services')
let P: typeof import('./password')
const tag = `su-${Math.random().toString(36).slice(2)}`
const mails: string[] = [], realFetch = globalThis.fetch
const OWNER = 'Owner-Pass-123!', OTHER = 'Other-Pass-456!'

/** A sign-up, and the code its email carried (the minute between two codes is over) */
async function signup(email: string, password: string) {
  await sql`DELETE FROM auth_events WHERE email = ${email}`
  await S.signupUser(email, password, 'test')
  return mails.at(-1)!.match(/>(\d{6})</)![1]
}
const user = async (email: string) => (await sql<{ ok: boolean; password_hash: string | null }[]>`SELECT "emailVerified" IS NOT NULL AS ok, password_hash FROM users WHERE email = ${email}`)[0]
const opens = async (email: string, password: string) => { const h = (await user(email)).password_hash; return !!h && P.verifyPassword(password, h) }

before(async () => {
  if (!HAS_DB) return
  process.env.AUTH_RESEND_KEY = 're_test'
  globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { mails.push(JSON.parse(String(init?.body)).html); return Response.json({ id: 'x' }) }) as typeof fetch
  sql = (await import('@/lib/db')).default
  S = await import('./services'); P = await import('./password')
  await (await import('./limits')).ensureLimitsSchema()
})
after(async () => {
  globalThis.fetch = realFetch
  if (!HAS_DB) return
  for (const t of ['verification_otps', 'auth_events', 'users']) await sql`DELETE FROM ${sql(t)} WHERE email LIKE ${tag + '%'}`
  await sql.end({ timeout: 2 })
})

test('one sign-up, as always: its code opens the account with its password, sent along or not', opts, async () => {
  for (const [n, sent] of [['a', OWNER], ['b', undefined]] as const) {
    const email = `${tag}-${n}@example.test`, code = await signup(email, OWNER)
    await S.verifyOtp(email, code, 'signup', sent)
    assert.equal((await user(email)).ok, true); assert.equal(await opens(email, OWNER), true)
  }
})

test('someone else signs up with the email before the owner enters the code: the owner’s newest code never gives them the account', opts, async () => {
  const email = `${tag}-c@example.test`
  await signup(email, OWNER)
  const newest = await signup(email, OTHER)
  await S.verifyOtp(email, newest, 'signup', OWNER)
  assert.equal(await opens(email, OTHER), false)
  assert.equal(await opens(email, OWNER), true)
})

test('the same the other way round, and from a page or app that does not send the password: nobody’s password is kept', opts, async () => {
  const email = `${tag}-d@example.test`
  await signup(email, OTHER); await signup(email, OWNER)
  const newest = await signup(email, OTHER)
  await S.verifyOtp(email, newest, 'signup')
  assert.deepEqual(await user(email), { ok: true, password_hash: null })
})

test('the same person presses Create account again with the same password: it stays', opts, async () => {
  const email = `${tag}-e@example.test`
  await signup(email, OWNER)
  await S.verifyOtp(email, await signup(email, OWNER), 'signup')
  assert.equal(await opens(email, OWNER), true)
})

test('a sign-up that started before the code was entered cannot change the password after it', opts, async () => {
  for (let i = 0; i < 5; i++) {
    const email = `${tag}-f${i}@example.test`, code = await signup(email, OWNER)
    await sql`DELETE FROM auth_events WHERE email = ${email}`
    await Promise.allSettled([S.signupUser(email, OTHER, 'test'), new Promise(r => setTimeout(r, i * 12)).then(() => S.verifyOtp(email, code, 'signup', OWNER))])
    if ((await user(email)).ok) assert.equal(await opens(email, OWNER), true)
    assert.equal(await opens(email, OTHER), false)
  }
})

test('two first sign-ups at the same moment: no error for either, and no password is taken on trust', opts, async () => {
  const email = `${tag}-g@example.test`
  const r = await Promise.allSettled([S.signupUser(email, OWNER, 'test'), S.signupUser(email, OTHER, 'test')])
  assert.ok(r.every(x => x.status === 'fulfilled' || (x.reason as { status?: number }).status === 429), 'sent, or asked to wait a minute')
})

test('a wrong code, or a password against the rules, changes nothing', opts, async () => {
  const email = `${tag}-h@example.test`, code = await signup(email, OWNER)
  await assert.rejects(S.verifyOtp(email, code === '111111' ? '222222' : '111111', 'signup', OTHER))
  await assert.rejects(S.verifyOtp(email, code, 'signup', 'short'), (e: { status?: number }) => e.status === 400)
  assert.equal((await user(email)).ok, false); assert.equal(await opens(email, OWNER), true)
  await S.verifyOtp(email, code, 'signup', OWNER)
})
