import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// A change of plan never leaves someone paying twice. Razorpay is a stub here. A local database only:
//   DATABASE_URL=…@127.0.0.1:5439/rp DB_SSL=off npx tsx --test src/server/services/billingOwed.test.ts
const local = ['127.0.0.1', 'localhost'].includes(URL.parse(process.env.DATABASE_URL ?? '')?.hostname ?? '')
const opts = { skip: local ? false : 'DATABASE_URL is not a local database' }
let sql: typeof import('@/lib/db').default, billing: typeof import('./billing')
const users: string[] = [], real = globalThis.fetch
let cancel: (id: string) => Response, status = 'active', asked: string[] = []
const json = (b: object, s = 200) => new Response(JSON.stringify(b), { status: s })

before(async () => {
  if (!local) return
  Object.assign(process.env, { RAZORPAY_KEY_ID: 'k', RAZORPAY_KEY_SECRET: 's' })
  sql = (await import('@/lib/db')).default; billing = await import('./billing')
  globalThis.fetch = (async (u: string, i?: RequestInit) => {
    const m = String(u).match(/\/subscriptions\/([^/]+)(\/cancel)?$/)
    if (!m) throw new Error(`not expected: ${u}`)
    asked.push(`${i?.method} ${m[1]}${m[2] ?? ''}`)
    return m[2] ? cancel(m[1]) : json({ id: m[1], status })
  }) as typeof fetch
})
beforeEach(() => { asked = []; status = 'active'; cancel = id => json({ id, status: 'cancelled' }) })
after(async () => {
  if (!local) return
  globalThis.fetch = real
  for (const id of users) await sql`DELETE FROM users WHERE id = ${id}`
  await sql`DELETE FROM billing_events WHERE id LIKE 'owed-%'`
  await sql.end({ timeout: 2 })
})

/** Someone on Starter who has just paid for Pro */
async function changing() {
  const k = crypto.randomUUID().slice(0, 8), old = `sub_old${k}`, next = `sub_new${k}`
  const [u] = await sql`INSERT INTO users (email, plan) VALUES (${`owed-${k}@x.test`}, 'starter') RETURNING id`
  users.push(u.id as string)
  await (await import('./billingSchema')).ensureBillingSchema()
  await sql`INSERT INTO subscriptions (user_id, plan, status, razorpay_subscription_id) VALUES (${u.id}, 'starter', 'active', ${old}), (${u.id}, 'creator', 'created', ${next})`
  const on = (subscriptionId: string, plan: string, ev: string) => billing.activate({ kind: 'active', userId: u.id as string, subscriptionId, plan: plan as never, expiresAt: new Date(Date.now() + 30 * 86_400_000) }, { id: `owed-${k}-${ev}`, type: 'subscription.charged' })
  const row = async (id: string) => (await sql`SELECT status, cancel_owed_at IS NOT NULL AS owed FROM subscriptions WHERE razorpay_subscription_id = ${id}`)[0]
  return { user: u.id as string, old, next, on, row, plan: async () => (await sql`SELECT plan FROM users WHERE id = ${u.id}`)[0].plan }
}

test('the old subscription is stopped with the change, and then owed no more', opts, async () => {
  const c = await changing()
  assert.equal(await c.on(c.next, 'creator', '1'), true)
  assert.deepEqual(asked, [`POST ${c.old}/cancel`])
  assert.deepEqual([{ ...await c.row(c.old) }, await c.plan()], [{ status: 'replaced', owed: false }, 'creator'])
})

test('Razorpay not reached, or the site stopped there: still owed, the same event does not lose it, and a later round stops it', opts, async () => {
  const c = await changing()
  cancel = () => { throw new Error('the copy died here') }
  await c.on(c.next, 'creator', '1')
  assert.equal((await c.row(c.old)).owed, true)
  cancel = id => json({ id, status: 'cancelled' }); asked = []
  assert.equal(await c.on(c.next, 'creator', '1'), false)   // (the event sent again)
  assert.deepEqual([asked, (await c.row(c.old)).owed], [[`POST ${c.old}/cancel`], false])
})

test('refused because it is over already: done; refused while it still runs: owed', opts, async () => {
  const c = await changing()
  cancel = () => json({ error: 'x' }, 400)
  await c.on(c.next, 'creator', '1')
  assert.equal((await c.row(c.old)).owed, true)
  status = 'cancelled'
  await billing.stopOwed()
  assert.equal((await c.row(c.old)).owed, false)
})

test('the old one charged once more: the plan they chose stays, and the old one is stopped', opts, async () => {
  const c = await changing()
  await c.on(c.next, 'creator', '1'); asked = []
  assert.equal(await c.on(c.old, 'starter', '2'), false)
  assert.equal(await c.plan(), 'creator')
  assert.deepEqual([(await c.row(c.next)).status, asked], ['active', [`POST ${c.old}/cancel`]])
})
