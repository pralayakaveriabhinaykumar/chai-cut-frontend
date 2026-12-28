import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aiRouterOn, routeFor, rungsFor, runLadder, LADDER, ROUTES, type Rung } from './router.js'

/** A fake transport: each rung answers through `reply`; every send is recorded in order */
function fakeTransport(reply: (rung: Rung, n: number) => string | Error) {
  const sent: Rung[] = []
  const send = async (rung: Rung) => {
    sent.push(rung)
    const r = reply(rung, sent.length)
    if (r instanceof Error) throw r
    return r
  }
  return { sent, send }
}
const busy = () => Object.assign(new Error('busy'), { status: 429 })
const stepOn429 = (e: unknown) => (e as { status?: number }).status === 429
const noWait = async () => {}

test('AI_ROUTER: only "on" turns it on (unset = the helper as today)', () => {
  assert.equal(aiRouterOn({}), false)
  assert.equal(aiRouterOn({ AI_ROUTER: '' }), false)
  assert.equal(aiRouterOn({ AI_ROUTER: 'off' }), false)
  assert.equal(aiRouterOn({ AI_ROUTER: 'yes' }), false)
  assert.equal(aiRouterOn({ AI_ROUTER: 'on' }), true)
  assert.equal(aiRouterOn({ AI_ROUTER: ' ON ' }), true)
})

test('the ladder is in the spec order and the open model rung is marked for no task (none tested at parity)', () => {
  assert.deepEqual(LADDER, ['key', 'vertex', 'vertex-priority', 'gemini-api', 'open'])
  for (const [task, route] of Object.entries(ROUTES)) assert.ok(!route.rungs.includes('open'), task)
  assert.deepEqual(routeFor('no-such-task'), routeFor('default'))
  assert.deepEqual(routeFor(undefined), routeFor('default'))
})

test('rungs: ladder order, only those marked for the task and configured here', () => {
  const route = { rungs: ['vertex-priority', 'key', 'vertex'] as Rung[] }
  assert.deepEqual(rungsFor(route, ['vertex', 'vertex-priority', 'key']), ['key', 'vertex', 'vertex-priority'])
  // (a configured rung the task does not mark is skipped; a marked rung not configured is skipped)
  assert.deepEqual(rungsFor({ rungs: ['vertex'] }, ['key', 'vertex', 'vertex-priority']), ['vertex'])
  assert.deepEqual(rungsFor({ rungs: ['key', 'vertex'] }, ['vertex']), ['vertex'])
  // (the open rung is never used, even when marked and offered: no open model is tested or wired)
  assert.deepEqual(rungsFor({ rungs: ['vertex', 'open'] }, ['vertex', 'open']), ['vertex'])
})

test('a 429 steps to the next rung', async () => {
  const t = fakeTransport(rung => rung === 'key' ? busy() : rung === 'vertex' ? busy() : `from ${rung}`)
  const out = await runLadder({
    route: routeFor('default'), available: ['key', 'vertex', 'vertex-priority'], send: t.send, canStep: stepOn429, wait: noWait,
  })
  assert.equal(out, 'from vertex-priority')
  assert.deepEqual(t.sent, ['key', 'vertex', 'vertex-priority'])
})

test('no 429: one send on the first rung (the same request as today)', async () => {
  const t = fakeTransport(rung => `from ${rung}`)
  assert.equal(await runLadder({ route: routeFor('default'), available: ['vertex', 'vertex-priority'], send: t.send, canStep: stepOn429, wait: noWait }), 'from vertex')
  assert.deepEqual(t.sent, ['vertex'])
})

test('a rung not marked for the task is skipped', async () => {
  const t = fakeTransport(rung => rung === 'vertex' ? busy() : `from ${rung}`)
  const out = await runLadder({
    route: { rungs: ['vertex', 'gemini-api'] }, available: ['key', 'vertex', 'vertex-priority', 'gemini-api'],
    send: t.send, canStep: stepOn429, wait: noWait,
  })
  assert.equal(out, 'from gemini-api')
  assert.deepEqual(t.sent, ['vertex', 'gemini-api'])
})

test('an error that is not a step (a bad request) is thrown at once, no other rung tried', async () => {
  const bad = Object.assign(new Error('bad'), { status: 400 })
  const t = fakeTransport(() => bad)
  await assert.rejects(runLadder({ route: routeFor('default'), available: ['key', 'vertex'], send: t.send, canStep: stepOn429, wait: noWait }), /bad/)
  assert.deepEqual(t.sent, ['key'])
})

test('every rung busy: the ladder is walked again after a wait, then the last error is thrown and busy mode is told', async () => {
  const t = fakeTransport(() => busy())
  const waits: number[] = []
  let busyTold = 0
  await assert.rejects(runLadder({
    route: routeFor('default'), available: ['vertex', 'vertex-priority'], send: t.send, canStep: stepOn429,
    rounds: 3, wait: async ms => { waits.push(ms) }, delayMs: round => round * 1000, onExhausted: () => { busyTold++ },
  }), (e: unknown) => (e as { status?: number }).status === 429)
  assert.deepEqual(t.sent, ['vertex', 'vertex-priority', 'vertex', 'vertex-priority', 'vertex', 'vertex-priority'])
  assert.deepEqual(waits, [1000, 2000])
  assert.equal(busyTold, 1)
})

test('busy on the first round, fine on the second: the answer comes back, busy mode not told', async () => {
  const t = fakeTransport((_r, n) => n <= 2 ? busy() : 'ok')
  let busyTold = 0
  assert.equal(await runLadder({
    route: routeFor('default'), available: ['vertex', 'vertex-priority'], send: t.send, canStep: stepOn429, wait: noWait, onExhausted: () => { busyTold++ },
  }), 'ok')
  assert.equal(busyTold, 0)
})

test('no rung left (nothing configured for the task): a clear error, nothing sent', async () => {
  const t = fakeTransport(() => 'ok')
  await assert.rejects(runLadder({ route: { rungs: ['key'] }, available: ['vertex'], send: t.send, canStep: stepOn429, wait: noWait }), /no AI model/i)
  assert.deepEqual(t.sent, [])
})
