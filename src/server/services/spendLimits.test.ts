import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkBeforePaidJob, dailyLimitInr, SPEND_LIMIT_MESSAGE, PAUSED_MESSAGE, DAILY_LIMIT_INR, type SpendDeps } from './spendLimits'
import { alertTeam } from './teamAlert'

// Spec 015 T042: SPEND_LIMITS=on (default off) refuses a paid job once the person's spend today (IST) reached
// their plan's daily ₹ limit. (And with SPEND_GUARD=on, a feature the worker paused is refused here too.)
function deps(o: { env?: Record<string, string>; plan?: string; spent?: number; paused?: string[]; spendFails?: boolean } = {}) {
  const calls = { plan: 0, spend: 0, paused: 0, alerts: [] as string[] }
  const d: SpendDeps = {
    env: o.env ?? {},
    planOf: async () => { calls.plan++; return o.plan ?? 'starter' },
    spendToday: async () => { calls.spend++; if (o.spendFails) throw new Error('db down'); return o.spent ?? 0 },
    pausedFeature: async f => { calls.paused++; return (o.paused ?? []).includes(f) },
    alert: async t => { calls.alerts.push(t) },
  }
  return { d, calls }
}

test('switches unset: no queries at all, every job goes ahead (today)', async () => {
  const { d, calls } = deps({ spent: 1e9, paused: ['make_clips'] })
  await checkBeforePaidJob('u1', 'make_clips', d)
  assert.deepEqual([calls.plan, calls.spend, calls.paused], [0, 0, 0])
})

test('over the plan\'s daily limit: refused (429) with the clear message, and one alert a day for that person', async () => {
  const limit = DAILY_LIMIT_INR.starter
  const { d, calls } = deps({ env: { SPEND_LIMITS: 'on' }, plan: 'starter', spent: limit + 1 })
  await assert.rejects(checkBeforePaidJob('u-over', 'export', d), (e: Error & { status?: number; expose?: boolean }) =>
    e.message === SPEND_LIMIT_MESSAGE && e.status === 429 && e.expose === true)
  await assert.rejects(checkBeforePaidJob('u-over', 'pro_edit', d))
  assert.equal(calls.alerts.length, 1)
  assert.match(calls.alerts[0], /daily spend limit/)
  assert.equal(calls.paused, 0, 'SPEND_GUARD off: spend_guard not read')
})

test('under the limit: goes ahead', async () => {
  const { d } = deps({ env: { SPEND_LIMITS: 'on' }, plan: 'creator', spent: 10 })
  await checkBeforePaidJob('u2', 'make_hook', d)
})

test('every plan has a limit, Unlimited too (a safety limit); the owner can set them by env', () => {
  for (const plan of ['free', 'trial', 'starter', 'creator', 'agency', 'unlimited']) assert.ok(dailyLimitInr(plan, {}) > 0, plan)
  assert.equal(dailyLimitInr('nonsense', {}), DAILY_LIMIT_INR.free)
  assert.equal(dailyLimitInr('starter', { SPEND_LIMITS_INR: 'starter:750, creator:3000' }), 750)
  assert.equal(dailyLimitInr('creator', { SPEND_LIMITS_INR: 'starter:750,creator:3000' }), 3000)
  assert.equal(dailyLimitInr('agency', { SPEND_LIMITS_INR: 'starter:750,agency:abc' }), DAILY_LIMIT_INR.agency)
})

test('a broken spend query never blocks a job (the limit is a safety net)', async () => {
  const { d } = deps({ env: { SPEND_LIMITS: 'on' }, spendFails: true })
  await checkBeforePaidJob('u3', 'make_clips', d)
})

test('SPEND_GUARD=on: a feature the worker paused is refused here, others go ahead', async () => {
  const { d, calls } = deps({ env: { SPEND_GUARD: 'on' }, paused: ['make_clips'] })
  await assert.rejects(checkBeforePaidJob('u4', 'make_clips', d), (e: Error & { status?: number }) => e.message === PAUSED_MESSAGE && e.status === 503)
  await checkBeforePaidJob('u4', 'export', d)
  assert.equal(calls.spend, 0, 'SPEND_LIMITS off: spend not read')
})

test('team alert: posted only when AGENTS_URL and LOCAL_AGENT_TOKEN are set, else console.error; never throws', async () => {
  const sent: string[] = []
  const errors: string[] = []
  const f = (async (url: string, init: RequestInit) => { sent.push(`${url} ${init.body}`); return new Response('{}', { status: 201 }) }) as typeof fetch
  await alertTeam('hello', { AGENTS_URL: 'https://a.example/', LOCAL_AGENT_TOKEN: 't' }, f, m => errors.push(m))
  assert.match(sent[0], /^https:\/\/a\.example\/api\/activity .*hello/)
  await alertTeam('quiet', {}, f, m => errors.push(m))
  assert.equal(sent.length, 1)
  assert.match(errors.join(), /quiet/)
  await alertTeam('down', { AGENTS_URL: 'https://a.example', LOCAL_AGENT_TOKEN: 't' }, (async () => { throw new Error('x') }) as typeof fetch, m => errors.push(m))
  assert.match(errors.join(), /down/)
})
