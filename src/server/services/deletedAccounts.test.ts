import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// The note kept when an account is deleted (deletedAccounts.ts; user, 2026-12-05): the Trial can't be had twice by
// deleting the account and signing up again with the same email; a blocked account can't come back that way;
// nobody else is touched. Uses a real database — only its own throwaway rows (@example.test users):
//   DATABASE_URL=… npx tsx --test src/server/services/deletedAccounts.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let sql: typeof import('@/lib/db').default
let account: typeof import('./account')
let notes: typeof import('./deletedAccounts')
let auth: typeof import('@/modules/auth/services')
let lockOf: typeof import('./accountDeletion').accountLock
let topup: typeof import('./topup')

const tag = Math.random().toString(36).slice(2)
const mail = (who: string) => `notes-${who}-${tag}@example.test`
const emails = ['trial', 'plain', 'blocked', 'other', 'again'].map(mail)

before(async () => {
  if (!HAS_DB) return
  // (never a real order: no Razorpay keys inside this test)
  delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET
  // (no secret, no notes: deletedAccounts.ts. A site always has one)
  if (!process.env.AUTH_SECRET && !process.env.NEXTAUTH_SECRET) process.env.AUTH_SECRET = 'only-for-this-test'
  sql = (await import('@/lib/db')).default
  account = await import('./account')
  notes = await import('./deletedAccounts')
  auth = await import('@/modules/auth/services')
  lockOf = (await import('./accountDeletion')).accountLock
  topup = await import('./topup')
  await notes.ensureDeletedAccountsSchema()
})

after(async () => {
  if (!HAS_DB) return
  for (const e of emails) await notes.forgetDeletedAccount(e)
  await sql`DELETE FROM topup_orders WHERE order_id LIKE ${`notes_order_${tag}%`}`
  await sql`DELETE FROM users WHERE email = ANY(${emails})`
  await sql.end({ timeout: 5 })
})

const newUser = async (email: string) =>
  (await sql<{ id: string }[]>`INSERT INTO users (email, plan, name, "emailVerified") VALUES (${email}, 'free', 'Ravi', now()) RETURNING id`)[0].id
const noteCount = async (email: string) =>
  (await sql`SELECT 1 FROM deleted_accounts WHERE email_code = ${notes.emailCode(email)}`).length

test('a deleted account that used the Trial: a note; the same email gets no second Trial', opts, async () => {
  const email = mail('trial')
  const id = await newUser(email)
  await sql`INSERT INTO topup_orders (order_id, user_id, pack, credits, amount_paise, status, paid_at) VALUES (${`notes_order_${tag}_1`}, ${id}, 'trial', 99, 4900, 'paid', now())`
  await account.purgeAccount(id)

  assert.equal(await noteCount(email), 1, 'a note is kept')
  const [row] = await sql<{ email_code: string }[]>`SELECT email_code FROM deleted_accounts WHERE email_code = ${notes.emailCode(email)}`
  assert.ok(!row.email_code.includes('@') && row.email_code.length === 64, 'it holds a one-way code, not the email')
  assert.equal(await notes.trialUsedBefore(email), true)
  assert.equal(await notes.trialUsedBefore(`  ${email.toUpperCase()} `), true, 'the same email in other case / spaces')
  assert.equal(await notes.blockedBefore(email), false, 'not blocked: can still sign up')
  assert.equal((await lockOf({ email })).state, 'ok')

  // signs up again with the same email and tries the Trial: refused before any order is made
  const again = await newUser(email)
  await assert.rejects(topup.startTopup(again, 'trial', email), /The Trial pack is once per account/)
  await sql`DELETE FROM users WHERE id = ${again}`
})

test('a deleted account that never used the Trial and was not blocked: no note at all', opts, async () => {
  const email = mail('plain')
  await account.purgeAccount(await newUser(email))
  assert.equal(await noteCount(email), 0)
  assert.equal(await notes.trialUsedBefore(email), false)
})

test('a deleted blocked account: it can not sign up again (form, email sign-up, Google)', opts, async () => {
  const email = mail('blocked')
  const id = await newUser(email)
  await sql`UPDATE users SET blocked_at = now() WHERE id = ${id}`
  await account.purgeAccount(id)

  assert.equal(await notes.blockedBefore(email), true)
  assert.equal((await lockOf({ email })).state, 'blocked', 'Google sign-in: blocked')
  assert.equal(await auth.accountStatus(email), 'blocked', 'the sign-in form: blocked')
  await assert.rejects(auth.signupUser(email, 'GoodPass123'), (e: Error & { status?: number }) => e.status === 403 && /blocked/.test(e.message), 'email sign-up: refused')
  assert.equal((await sql`SELECT 1 FROM users WHERE email = ${email}`).length, 0, 'no account was made')

  // support removes the note: the email is free again
  assert.equal(await notes.forgetDeletedAccount(email), true)
  assert.equal(await notes.blockedBefore(email), false)
  assert.equal(await auth.accountStatus(email), 'none')
})

test('someone else (same name, another email) is never affected', opts, async () => {
  const other = mail('other')
  assert.equal(await notes.trialUsedBefore(other), false)
  assert.equal(await notes.blockedBefore(other), false)
  assert.equal((await lockOf({ email: other })).state, 'ok')
  assert.equal(await auth.accountStatus(other), 'none')
})

test('the Trial note counts for 2 years only', opts, async () => {
  const email = mail('again')
  const id = await newUser(email)
  await sql`INSERT INTO topup_orders (order_id, user_id, pack, credits, amount_paise, status, paid_at) VALUES (${`notes_order_${tag}_2`}, ${id}, 'trial', 99, 4900, 'paid', now())`
  await account.purgeAccount(id)
  assert.equal(await notes.trialUsedBefore(email), true)
  await sql`UPDATE deleted_accounts SET trial_at = now() - interval '2 years 1 day' WHERE email_code = ${notes.emailCode(email)}`
  assert.equal(await notes.trialUsedBefore(email), false, 'after 2 years the Trial can be had again')
})
