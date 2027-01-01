import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// Deleting an account keeps its payments (invoices) and AI cost rows, unlinked, and deletes everything else
// (user, 2026-12-05). Uses a real database — only its own throwaway rows (an @example.test user):
//   DATABASE_URL=… npx tsx --test src/server/services/accountPurge.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let sql: typeof import('@/lib/db').default
let account: typeof import('./account')
const tag = Math.random().toString(36).slice(2)
const payId = `pay_purgetest_${tag}`

before(async () => {
  if (!HAS_DB) return
  sql = (await import('@/lib/db')).default
  account = await import('./account')
})

after(async () => {
  if (!HAS_DB) return
  // leave nothing behind: the test's own payment and AI rows (the user is already gone)
  await sql`DELETE FROM payments WHERE razorpay_payment_id = ${payId}`
  await sql`DELETE FROM ai_usage WHERE purpose = ${`purge-test-${tag}`}`
  await sql`DELETE FROM users WHERE email = ANY(${[`purge-${tag}@example.test`, `purge-self-${tag}@example.test`]})`
  await sql.end({ timeout: 5 })
})

test('deleting your own account gives back who it was (for the "account deleted" email) and deletes it', opts, async () => {
  const email = `purge-self-${tag}@example.test`
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, name, "emailVerified") VALUES (${email}, 'free', 'Test Self', now()) RETURNING id`
  const who = await account.deleteAccount(u.id, undefined)
  assert.deepEqual(who, { email, name: 'Test Self' })
  assert.equal((await sql`SELECT 1 FROM users WHERE id = ${u.id}`).length, 0, 'the account is deleted')
})

test('deleting an account keeps its invoices and AI costs (unlinked) and deletes the rest', opts, async () => {
  const email = `purge-${tag}@example.test`
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, name, "emailVerified") VALUES (${email}, 'free', 'Test Purge', now()) RETURNING id`
  const customer = { name: 'Test Purge', email, gstin: null, stateCode: '36', address: 'Test address' }
  await sql`
    INSERT INTO payments (user_id, razorpay_payment_id, plan, amount_paise, paid_at, gst_rate, taxable_paise, cgst_paise, sgst_paise, igst_paise, place_of_supply, customer, seller)
    VALUES (${u.id}, ${payId}, 'starter', 59900, now(), 18, 50763, 4568, 4569, 0, '36', ${sql.json(customer as never)}, ${sql.json({ legalName: 'Test seller' } as never)})`
  await sql`INSERT INTO ai_usage (user_id, purpose, model) VALUES (${u.id}, ${`purge-test-${tag}`}, 'test-model')`
  await sql`INSERT INTO credit_grants (user_id, kind, amount, remaining, source_ref) VALUES (${u.id}, 'bonus', 10, 10, ${`purge-test-${tag}`})`

  await account.purgeAccount(u.id)

  // the account and its credits: gone
  assert.equal((await sql`SELECT 1 FROM users WHERE id = ${u.id}`).length, 0, 'the account is deleted')
  assert.equal((await sql`SELECT 1 FROM credit_grants WHERE source_ref = ${`purge-test-${tag}`}`).length, 0, 'its credits are deleted')

  // the invoice: kept in full, no longer linked
  const [pay] = await sql<{ user_id: string | null; amount_paise: number; cgst_paise: number; customer: typeof customer }[]>`
    SELECT user_id, amount_paise, cgst_paise, customer FROM payments WHERE razorpay_payment_id = ${payId}`
  assert.ok(pay, 'the payment row is kept')
  assert.equal(pay.user_id, null, 'its link to the account is cleared')
  assert.equal(pay.amount_paise, 59900)
  assert.equal(pay.cgst_paise, 4568)
  assert.equal(pay.customer.name, 'Test Purge', "the customer's details on the invoice stay")
  assert.equal(pay.customer.email, email)

  // the AI cost row: kept, unlinked
  const [ai] = await sql<{ user_id: string | null }[]>`SELECT user_id FROM ai_usage WHERE purpose = ${`purge-test-${tag}`}`
  assert.ok(ai, 'the AI cost row is kept')
  assert.equal(ai.user_id, null, 'its link to the account is cleared')
})

test("a video's files all go with the account: its sound, its editing copy and its picture", opts, async () => {
  const { r2 } = await import('@/lib/r2')
  const gone: string[] = [], send = r2.send
  // (storage faked: nothing real is listed or deleted)
  r2.send = (async (c: { input: { Delete?: { Objects: { Key: string }[] } } }) => { gone.push(...(c.input.Delete?.Objects ?? []).map(o => o.Key)); return {} }) as never
  try {
    const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, name, "emailVerified") VALUES (${`purge-${tag}@example.test`}, 'free', 'Test Files', now()) RETURNING id`
    await sql`INSERT INTO videos (user_id, source_type, storage_path, status) VALUES (${u.id}, 'upload', ${`raw/${u.id}/v1.mp4`}, 'ready')`
    await account.purgeAccount(u.id)
    for (const f of ['v1.mp4', 'v1_audio.flac', 'v1_proxy.mp4', 'v1_poster.jpg']) assert.ok(gone.includes(`raw/${u.id}/${f}`), `${f} was left in storage`)
  } finally { r2.send = send }
})

test('B-roll AI pictures kept for the creator (broll-ai/<id>/, the worker\'s lib/aiBroll.ts) go with the account', opts, async () => {
  const { r2 } = await import('@/lib/r2')
  const listed: string[] = [], send = r2.send
  // (storage faked: the folders asked for are noted, nothing real is listed or deleted)
  r2.send = (async (c: { input: { Prefix?: string } }) => { if (c.input.Prefix) listed.push(c.input.Prefix); return {} }) as never
  try {
    const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, name, "emailVerified") VALUES (${`purge-${tag}@example.test`}, 'free', 'Test B-roll', now()) RETURNING id`
    await account.purgeAccount(u.id)
    assert.ok(listed.includes(`broll-ai/${u.id}/`), listed.join(' | '))
  } finally { r2.send = send }
})
