import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// Emailed codes under many guesses at once, and what a new password signs out. Real Postgres:
//   DATABASE_URL=… DB_SSL=off npx tsx --test src/modules/auth/passwords.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }
let sql: typeof import('@/lib/db').default
let S: typeof import('./services')
let D: typeof import('./devices')
const tag = `pw-${Math.random().toString(36).slice(2)}`

async function account(n: string, password?: string) {
  const { hashPassword } = await import('./password')
  const email = `${tag}-${n}@example.test`
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, "emailVerified", password_hash) VALUES (${email}, now(), ${password ? await hashPassword(password) : null}) RETURNING id`
  return { id: u.id, email }
}
async function code(email: string, otp: string, purpose = 'password_reset') {
  const { hashOtp } = await import('./otp')
  await sql`INSERT INTO verification_otps (email, otp_hash, purpose, expires_at) VALUES (${email}, ${hashOtp(otp)}, ${purpose}, now() + interval '10 minutes')`
}
/** A device signed in on another copy of the site: only its row */
async function device(userId: string) {
  const id = crypto.randomUUID()
  await sql`INSERT INTO user_sessions (id, user_id) VALUES (${id}, ${userId})`
  await sql`UPDATE users SET session_id = ${id} WHERE id = ${userId}`
  return id
}

before(async () => {
  if (!HAS_DB) return
  sql = (await import('@/lib/db')).default
  S = await import('./services'); D = await import('./devices')
  await D.ensureDevicesSchema()
})
after(async () => {
  if (!HAS_DB) return
  await sql`DELETE FROM verification_otps WHERE email LIKE ${tag + '%'}`
  await sql`DELETE FROM users WHERE email LIKE ${tag + '%'}`
  await sql.end({ timeout: 2 })
})

test('200 wrong codes at the same moment: 5 are checked, the rest are refused', opts, async () => {
  const { email } = await account('burst')
  await code(email, '123456')
  const tries = await Promise.allSettled(Array.from({ length: 200 }, () => S.verifyOtp(email, '000000', 'password_reset')))
  const status = tries.map(t => t.status === 'rejected' ? (t.reason as { status?: number }).status : 200)
  assert.equal(status.filter(s => s === 400).length, 5)
  assert.equal(status.filter(s => s === 429).length, 195)
  await assert.rejects(S.verifyOtp(email, '123456', 'password_reset'), (e: { status?: number }) => e.status === 429, 'the right code comes too late')
})

test('the right code sent many times at once works once', opts, async () => {
  const { email } = await account('once')
  await code(email, '123456')
  const tries = await Promise.allSettled(Array.from({ length: 5 }, () => S.verifyOtp(email, '123456', 'password_reset')))
  assert.equal(tries.filter(t => t.status === 'fulfilled').length, 1)
})

test('an expired code is refused and says so', opts, async () => {
  const { email } = await account('old')
  await code(email, '123456')
  await sql`UPDATE verification_otps SET expires_at = now() - interval '1 second' WHERE email = ${email}`
  await assert.rejects(S.verifyOtp(email, '123456', 'password_reset'), /expired/)
})

test('a password change signs out the other devices, not the one it was made on', opts, async () => {
  const { changePassword } = await import('@/server/services/account')
  const u = await account('change', 'Old-Pass-123!')
  const phone = await device(u.id), laptop = await device(u.id)
  await changePassword(u.id, 'Old-Pass-123!', 'New-Pass-123!', laptop)
  assert.equal(await D.isCurrentSession(u.id, phone), false)
  assert.equal(await D.isCurrentSession(u.id, laptop), true)
})

test('a changed and a reset password leave a record, with no email in it', opts, async () => {
  const { changePassword } = await import('@/server/services/account')
  const u = await account('record', 'Old-Pass-123!')
  await changePassword(u.id, 'Old-Pass-123!', 'New-Pass-123!', undefined)
  await code(u.email, '123456')
  await S.resetPassword(u.email, '123456', 'New-Pass-456!')
  const rows = await sql`SELECT what, ids FROM account_records WHERE user_id = ${u.id} ORDER BY id`
  assert.deepEqual(rows.map(r => [r.what, r.ids]), [['password_changed', []], ['password_reset', []]])
})

test('a sign-in from before devices were kept is signed out by a new password too', opts, async () => {
  const { changePassword } = await import('@/server/services/account')
  const u = await account('before-ids', 'Old-Pass-123!')
  assert.equal(await D.isCurrentSession(u.id, undefined), true)
  await changePassword(u.id, 'Old-Pass-123!', 'New-Pass-123!', undefined)
  assert.equal(await D.isCurrentSession(u.id, undefined), false)
})

test('a wrong current password signs nobody out', opts, async () => {
  const { changePassword } = await import('@/server/services/account')
  const u = await account('wrong', 'Old-Pass-123!')
  const phone = await device(u.id)
  await assert.rejects(changePassword(u.id, 'not-it', 'New-Pass-123!', undefined))
  assert.equal(await D.isCurrentSession(u.id, phone), true)
})

test('a password reset signs out every device, and only that account\'s', opts, async () => {
  const u = await account('reset', 'Old-Pass-123!'), other = await account('other')
  const phone = await device(u.id), laptop = await device(u.id), theirs = await device(other.id)
  await code(u.email, '123456')
  await S.resetPassword(u.email, '123456', 'New-Pass-123!')
  assert.deepEqual([await D.isCurrentSession(u.id, phone), await D.isCurrentSession(u.id, laptop)], [false, false])
  assert.equal(await D.isCurrentSession(other.id, theirs), true)
})

test('the website knows its own device from either cookie', async () => {
  process.env.AUTH_SECRET ??= 'local-test-only-0123456789abcdef'
  const { encode } = await import('next-auth/jwt')
  const { NextRequest } = await import('next/server')
  const { sessionId } = await import('./sessionId')
  for (const name of ['authjs.session-token', '__Secure-authjs.session-token']) {
    const cookie = await encode({ token: { sid: 'device-1' }, secret: process.env.AUTH_SECRET, salt: name })
    assert.equal(await sessionId(new NextRequest('http://localhost/x', { headers: { cookie: `${name}=${cookie}` } })), 'device-1')
  }
  assert.equal(await sessionId(new NextRequest('http://localhost/x')), undefined)
})
