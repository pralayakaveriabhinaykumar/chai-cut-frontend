import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// A change of plan never leaves someone paying twice. Razorpay is a stub here. A local database only:
//   DATABASE_URL=…@127.0.0.1:5439/rp DB_SSL=off npx tsx --test src/server/services/billingOwed.test.ts
const local = ['127.0.0.1', 'localhost'].includes(URL.parse(process.env.DATABASE_URL ?? '')?.hostname ?? '')
const opts = { skip: local ? false : 'DATABASE_URL is not a local database' }
let sql: typeof import('@/lib/db').default, billing: typeof import('./billing')
const users: string[] = [], real = globalThis.fetch
let paidAgo: number | null = null
let cancel: (id: string) => Response, status = 'active', asked: string[] = [], look: (id: string) => Response
const json = (b: object, s = 200) => new Response(JSON.stringify(b), { status: s })

before(async () => {
  if (!local) return
  Object.assign(process.env, { RAZORPAY_KEY_ID: 'k', RAZORPAY_KEY_SECRET: 's' })
  sql = (await import('@/lib/db')).default; billing = await import('./billing')
  globalThis.fetch = (async (u: string, i?: RequestInit) => {
    if (paidAgo != null && /\/payments\/[^/]+$/.test(String(u))) return json({ id: 'p', amount: 1, currency: 'INR', status: 'authorized', created_at: Math.floor(Date.now() / 1000) - paidAgo })
    const m = String(u).match(/\/subscriptions\/([^/]+)(\/cancel)?$/)
    if (!m) throw new Error(`not expected: ${u}`)
    asked.push(`${i?.method} ${m[1]}${m[2] ?? ''}`)
    return m[2] ? cancel(m[1]) : look(m[1])
  }) as typeof fetch
})
beforeEach(() => { asked = []; paidAgo = null; status = 'active'; look = id => json({ id, status }); cancel = id => json({ id, status: 'cancelled' }) })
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
  const on = (subscriptionId: string, plan: string, ev: string, paid?: Date) => billing.activate({ kind: 'active', userId: u.id as string, subscriptionId, plan: plan as never, expiresAt: new Date(Date.now() + 30 * 86_400_000), ...(paid ? { payment: { id: `pay_${k}${ev}`, amountPaise: 50000, currency: 'INR' as const, paidAt: paid } } : {}) }, { id: `owed-${k}-${ev}`, type: 'subscription.charged' })
  const row = async (id: string) => (await sql`SELECT status, cancel_owed_at IS NOT NULL AS owed FROM subscriptions WHERE razorpay_subscription_id = ${id}`)[0]
  return { user: u.id as string, k, old, next, on, row, plan: async () => (await sql`SELECT plan FROM users WHERE id = ${u.id}`)[0].plan }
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

test('a failed renewal, then another plan, then the old one is charged after all: the plan they chose stays', opts, async () => {
  const c = await changing()
  await billing.endSubscription({ kind: 'ended', subscriptionId: c.old, expiresAt: null } as never, { id: `owed-${c.k}-h`, type: 'subscription.halted' })
  await c.on(c.next, 'creator', '1')
  assert.deepEqual([asked, (await c.row(c.old)).status], [[`POST ${c.old}/cancel`], 'replaced'])
  assert.equal(await c.on(c.old, 'starter', '2'), false)
  assert.deepEqual([await c.plan(), (await c.row(c.next)).status], ['creator', 'active'])
})

test('two checkouts, the first one’s payment told last: the later choice stays, the first is stopped', opts, async () => {
  const c = await changing()
  await sql`UPDATE subscriptions SET status = 'created', created_at = now() - interval '5 minutes' WHERE razorpay_subscription_id = ${c.old}`
  await c.on(c.next, 'creator', '1')
  assert.equal(await c.on(c.old, 'starter', '2', new Date(Date.now() - 4 * 60_000)), false)
  assert.deepEqual([await c.plan(), { ...await c.row(c.old) }, asked], ['creator', { status: 'replaced', owed: false }, [`POST ${c.old}/cancel`]])
})

test('the first checkout’s "activated", told last and without its payment: when its month began counts, not now', opts, async () => {
  const c = await changing(), { subscriptionChange } = await import('@/lib/razorpay')
  await sql`UPDATE subscriptions SET status = 'created', created_at = now() - interval '5 minutes' WHERE razorpay_subscription_id = ${c.old}`
  await c.on(c.next, 'creator', '1')
  const began = Math.floor(Date.now() / 1000) - 240
  const told = subscriptionChange({ event: 'subscription.activated', payload: { subscription: { entity: { id: c.old, status: 'active', current_start: began, current_end: began + 30 * 86_400, notes: { user_id: c.user, plan: 'starter', currency: 'INR' } } } } } as never)
  assert.equal(told?.kind, 'active')
  assert.equal(await billing.activate(told as never), false)
  assert.deepEqual([await c.plan(), { ...await c.row(c.old) }, asked], ['creator', { status: 'replaced', owed: false }, [`POST ${c.old}/cancel`]])
})
test('sixty that can’t be stopped don’t keep one that can waiting', opts, async () => {
  const c = await changing(), stuck = Array.from({ length: 60 }, (_, i) => `sub_stuck${c.k}${i}`)
  await sql`INSERT INTO subscriptions (user_id, plan, status, razorpay_subscription_id, cancel_owed_at) SELECT ${c.user}, 'starter', 'replaced', s, now() - interval '1 day' FROM unnest(${stuck}::text[]) s`
  await sql`UPDATE subscriptions SET status = 'replaced', cancel_owed_at = now() WHERE razorpay_subscription_id = ${c.old}`
  cancel = id => (id === c.old ? json({ id, status: 'cancelled' }) : json({}, 400))
  await billing.stopOwed(c.user); await billing.stopOwed(c.user)
  assert.equal((await c.row(c.old)).owed, false)
})

test('those replaced before this was written down are owed, once', opts, async () => {
  const c = await changing()
  const b = (await import('node:fs')).readFileSync(new URL('./billingSchema.ts', import.meta.url), 'utf8').match(/DO \$\$[\s\S]*?END \$\$/)![0]
  await sql.begin(async tx => {
    await tx`UPDATE subscriptions SET status = 'replaced' WHERE razorpay_subscription_id = ${c.old}`
    await tx`ALTER TABLE subscriptions DROP COLUMN cancel_owed_at`
    await tx.unsafe(b)
    const owed = async () => (await tx`SELECT cancel_owed_at IS NOT NULL AS o FROM subscriptions WHERE razorpay_subscription_id = ${c.old}`)[0].o
    assert.equal(await owed(), true)
    await tx`UPDATE subscriptions SET cancel_owed_at = NULL WHERE razorpay_subscription_id = ${c.old}`; await tx.unsafe(b)
    assert.equal(await owed(), false)
    throw new Error('undo')
  }).catch(e => { if (e.message !== 'undo') throw e })
})

test('deleting an account stops what it pays first; not stopped: nothing is deleted; unknown to Razorpay: deleted', opts, async () => {
  const { purgeAccount } = await import('./account'), { r2 } = await import('@/lib/r2'), send = r2.send
  r2.send = (async () => ({})) as never
  const there = async (u: string) => (await sql`SELECT 1 FROM users WHERE id = ${u}`).length === 1
  try {
    const c = await changing()
    cancel = () => json({}, 500)
    await assert.rejects(purgeAccount(c.user), { status: 503 })
    assert.deepEqual([await there(c.user), (await c.row(c.old)).status], [true, 'active'])
    cancel = id => json({ id, status: 'cancelled' }); asked = []
    await purgeAccount(c.user)
    assert.deepEqual([await there(c.user), asked.sort()], [false, [`POST ${c.next}/cancel`, `POST ${c.old}/cancel`].sort()])
    const d = await changing()
    cancel = look = () => json({ error: 'The id provided does not exist' }, 400)
    await purgeAccount(d.user)
    assert.equal(await there(d.user), false)
  } finally { r2.send = send }
})

test('an older checkout paid last is the later choice: it is turned on, the other stopped', opts, async () => {
  const c = await changing()
  await sql`UPDATE subscriptions SET status = 'created', created_at = now() - interval '5 minutes' WHERE razorpay_subscription_id = ${c.old}`
  await c.on(c.next, 'creator', '1', new Date(Date.now() - 60_000))
  const page = await billing.activateAfterCheckout(c.user, c.old, `pay_${c.k}z`)
  assert.deepEqual([page.plan, await c.plan(), { ...await c.row(c.next) }], ['starter', 'starter', { status: 'replaced', owed: false }])
})

test('paid in the browser just now: on, whatever start Razorpay gives its month', opts, async () => {
  const c = await changing()
  await sql`UPDATE subscriptions SET status = 'created', created_at = now() - interval '5 minutes' WHERE razorpay_subscription_id = ${c.old}`
  await c.on(c.next, 'creator', '1', new Date(Date.now() - 110 * 60_000))
  look = id => json({ id, status: 'active', current_start: Math.floor(Date.now() / 1000) - 36_000 })
  assert.equal((await billing.activateAfterCheckout(c.user, c.old, `pay_${c.k}y`)).plan, 'starter')
})

test('told by the browser long after it was paid: a plan paid for since stays on', opts, async () => {
  const c = await changing()
  await sql`UPDATE subscriptions SET status = 'created' WHERE razorpay_subscription_id = ${c.old}`
  await c.on(c.next, 'creator', '1', new Date(Date.now() - 5 * 60_000))
  paidAgo = 15 * 60
  assert.deepEqual([(await billing.activateAfterCheckout(c.user, c.old, `pay_${c.k}x`)).plan, { ...await c.row(c.next) }], ['creator', { status: 'active', owed: false }])
})

test('deleting an account: an unpaid checkout Razorpay won’t cancel holds nothing up; one being paid does, and the plan in use is not touched', opts, async () => {
  const { purgeAccount } = await import('./account'), { r2 } = await import('@/lib/r2'), send = r2.send
  r2.send = (async () => ({})) as never
  try {
    const c = await changing(), no = (state: string) => { cancel = id => (id === c.next ? json({}, 400) : json({ id, status: 'cancelled' })); look = id => json({ id, status: state }); asked = [] }
    no('authenticated')
    await assert.rejects(purgeAccount(c.user), { status: 503 })
    assert.ok(!asked.includes(`POST ${c.old}/cancel`))
    no('created')
    await purgeAccount(c.user)
    assert.equal((await sql`SELECT 1 FROM users WHERE id = ${c.user}`).length, 0)
    // it is paid after all: stopped; not stopped: an error, so it is told again
    cancel = () => json({}, 500); look = cancel
    await assert.rejects(c.on(c.next, 'creator', '8'))
    cancel = id => json({ id, status: 'cancelled' }); asked = []
    assert.equal(await c.on(c.next, 'creator', '8'), false)
    assert.deepEqual(asked, [`POST ${c.next}/cancel`])
    // one this site never knew is somebody else's
    asked = []
    assert.equal(await c.on(`sub_other${c.k}`, 'creator', '9').catch(() => false), false)
    assert.deepEqual(asked, [])
    await sql`DELETE FROM billing_gone WHERE razorpay_subscription_id LIKE ${'%' + c.k}`
  } finally { r2.send = send }
})
