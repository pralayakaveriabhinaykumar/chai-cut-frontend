import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// Company details (name, GSTIN, state, address) go on invoices only on Agency (plans.ts gstInvoices,
// user 2026-11-19). Needs a database:
//   DATABASE_URL=postgresql://postgres@localhost:5433/shortcut_local npx tsx --test src/server/services/invoiceDetails.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let sql: typeof import('@/lib/db').default
let invoices: typeof import('./invoices')
const users: string[] = []

before(async () => {
  if (!HAS_DB) return
  sql = (await import('@/lib/db')).default
  // On an empty database (a throwaway one) the two users columns these payments read; the rig already has them
  await sql`CREATE TABLE IF NOT EXISTS users (id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, name TEXT, email TEXT NOT NULL)`
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS plan TEXT DEFAULT 'free'`
  await sql`CREATE TABLE IF NOT EXISTS subscriptions (id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, user_id UUID, plan TEXT, status TEXT)`
  invoices = await import('./invoices')
  await (await import('./billingSchema')).ensureBillingSchema()
})
after(async () => {
  if (!HAS_DB) return
  if (users.length) {
    await sql`DELETE FROM payments WHERE user_id = ANY(${users})`
    await sql`DELETE FROM users WHERE id = ANY(${users})`
  }
  await sql.end({ timeout: 2 })
})

async function newUser(plan: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, name) VALUES (${`inv-test-${Math.random().toString(36).slice(2)}@example.test`}, ${plan}, 'Account Name') RETURNING id`
  users.push(u.id)
  return u.id
}
/** A saved profile, written straight in (as an account that was on Agency before would have it) */
async function saveProfile(userId: string) {
  await sql`INSERT INTO billing_profiles (user_id, name, gstin, state_code, address)
    VALUES (${userId}, 'Acme Media Pvt Ltd', '27AABCS1234A1Z5', '27', 'Mumbai') ON CONFLICT (user_id) DO NOTHING`
}
async function pay(userId: string, plan: string) {
  const id = `pay_inv_${Math.random().toString(36).slice(2)}`
  const rowId = await invoices.recordPayment(userId, null, plan, { id, amountPaise: 48900, paidAt: new Date() } as never)
  assert.ok(rowId, 'the payment is recorded')
  const [p] = await sql<{ customer: { name: string | null; gstin: string | null; stateCode: string | null; address: string | null }; place_of_supply: string; igst_paise: number }[]>`
    SELECT customer, place_of_supply, igst_paise FROM payments WHERE id = ${rowId}`
  return p
}

test('a Pro account (and Agency, not sold since 2026-11-21) gets its company details on the invoice, for the plan and for a top-up', opts, async () => {
  for (const [acct, plan] of [['creator', 'creator'], ['creator', 'topup:medium'], ['agency', 'agency'], ['agency', 'topup:medium']]) {
    const u = await newUser(acct)
    await saveProfile(u)
    const p = await pay(u, plan)
    assert.equal(p.customer.name, 'Acme Media Pvt Ltd', plan)
    assert.equal(p.customer.gstin, '27AABCS1234A1Z5', plan)
    assert.equal(p.customer.address, 'Mumbai', plan)
    assert.equal(p.place_of_supply, '27', `${plan}: their state decides the tax`)
  }
})

test('a payment in dollars is an export: no GST, place of supply outside India, kept in cents with the rupees settled', opts, async () => {
  for (const acct of ['starter', 'creator']) {
    const u = await newUser(acct)
    await saveProfile(u)   // an Indian state saved on the profile does not make a dollar payment Indian
    const id = `pay_usd_${Math.random().toString(36).slice(2)}`
    const rowId = await invoices.recordPayment(u, null, 'topup:medium', { id, amountPaise: 700, currency: 'USD', paidAt: new Date(), baseAmountPaise: 61600 })
    assert.ok(rowId)
    const [p] = await sql<{ currency: string; amount_paise: number; base_amount_paise: number | null; gst_rate: string; taxable_paise: number; cgst_paise: number; sgst_paise: number; igst_paise: number; place_of_supply: string }[]>`
      SELECT currency, amount_paise, base_amount_paise, gst_rate, taxable_paise, cgst_paise, sgst_paise, igst_paise, place_of_supply FROM payments WHERE id = ${rowId}`
    assert.equal(p.currency, 'USD', acct)
    assert.equal(p.amount_paise, 700)
    assert.equal(p.base_amount_paise, 61600)
    assert.equal(Number(p.gst_rate), 0)
    assert.deepEqual([p.taxable_paise, p.cgst_paise, p.sgst_paise, p.igst_paise], [700, 0, 0, 0])
    assert.equal(p.place_of_supply, '96')
    const inv = (await invoices.listPayments(u))[0]
    assert.equal(inv.currency, 'USD')
  }
})

test('dollars from an Indian card (the 30 Nov $1.99 Trial): the export invoice as before, the card kept for the admin, the admins told', opts, async () => {
  // which payments are marked: only dollars with Razorpay saying "issued in India"
  assert.equal(invoices.indianCardInDollars({ currency: 'USD', international: false }), true)
  assert.equal(invoices.indianCardInDollars({ currency: 'USD', international: true }), false)
  assert.equal(invoices.indianCardInDollars({ currency: 'USD' }), false)
  assert.equal(invoices.indianCardInDollars({ currency: 'INR', international: false }), false)
  const p = { id: 'pay_U6LDF2A0BxyyKV', amountPaise: 199, currency: 'USD' as const, paidAt: new Date(), baseAmountPaise: 18008, international: false }
  const mail = invoices.indianCardEmail({ email: 'buyer@example.test', what: 'Trial', p })
  assert.equal(mail.subject, 'Paid in dollars with an Indian card: $1.99 (₹180.08 settled)')
  assert.match(mail.text, /buyer@example\.test paid \$1\.99 \(₹180\.08 settled\) for Trial in US dollars/)
  assert.match(mail.text, /pay_U6LDF2A0BxyyKV/)
  assert.match(mail.text, /0% GST under the LUT/)

  for (const [international, kept] of [[false, false], [true, true], [undefined, null]] as const) {
    const u = await newUser('free')
    const id = `pay_card_${Math.random().toString(36).slice(2)}`
    const rowId = await invoices.recordPayment(u, null, 'topup:trial', { id, amountPaise: 199, currency: 'USD', paidAt: new Date(), baseAmountPaise: 18008, ...(international === undefined ? {} : { international }) })
    assert.ok(rowId)
    const [r] = await sql<{ card_international: boolean | null; gst_rate: string; place_of_supply: string }[]>`SELECT card_international, gst_rate, place_of_supply FROM payments WHERE id = ${rowId}`
    assert.equal(r.card_international, kept, String(international))
    // the invoice is the export one whatever the card (the user's choice: flag it, keep the invoice)
    assert.deepEqual([Number(r.gst_rate), r.place_of_supply], [0, '96'])
  }
})

test('a rupee payment is still taxed as before and is recorded as INR', opts, async () => {
  const u = await newUser('starter')
  const id = `pay_inr_${Math.random().toString(36).slice(2)}`
  const rowId = await invoices.recordPayment(u, null, 'starter', { id, amountPaise: 59900, currency: 'INR', paidAt: new Date() })
  const [p] = await sql<{ currency: string; gst_rate: string; taxable_paise: number }[]>`SELECT currency, gst_rate, taxable_paise FROM payments WHERE id = ${rowId}`
  assert.equal(p.currency, 'INR')
  assert.equal(Number(p.gst_rate), invoices.sellerDetails().gstRate)
  assert.ok(p.taxable_paise < 59900 || invoices.sellerDetails().gstRate === 0)
})

test('the first Pro payment uses the details even before the account shows Pro', opts, async () => {
  const u = await newUser('starter')
  await saveProfile(u)
  const p = await pay(u, 'creator')
  assert.equal(p.customer.gstin, '27AABCS1234A1Z5')
})

test('Starter and the Trial get the plain invoice: account name, no GSTIN, our state', opts, async () => {
  for (const [plan, paid] of [['starter', 'starter'], ['starter', 'topup:small'], ['trial', 'topup:trial'], ['free', 'topup:trial']] as const) {
    const u = await newUser(plan)
    await saveProfile(u)   // kept from an earlier Pro month: saved but not used
    const p = await pay(u, paid)
    assert.equal(p.customer.name, 'Account Name', plan)
    assert.equal(p.customer.gstin, null, plan)
    assert.equal(p.customer.address, null, plan)
    assert.equal(p.customer.stateCode, null, plan)
    assert.equal(p.place_of_supply, invoices.sellerDetails().stateCode, plan)
    assert.equal(p.igst_paise, 0, `${plan}: same state as us, so no IGST`)
  }
})
