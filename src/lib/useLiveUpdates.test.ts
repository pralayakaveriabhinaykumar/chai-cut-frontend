// Live updates in the tab (spec 015 T072), with a fake EventSource and fake clocks.
// Run: npx tsx --test src/lib/useLiveUpdates.test.ts
import { test, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createLiveStream, liveSourceFor, startLivePaced, liveInterval, parseLiveEvent, type EventSourceLike, type LiveSource } from './useLiveUpdates'
import { startPolling, POLL_FAST_MS, POLL_SLOW_MS } from './usePolling'
import { WATCHDOG_MS, LIVE_FALLBACK_MS } from './liveEvents'

const J = 'eeeeeeee-2222-4333-8444-555555555555'

class FakePage {
  hidden = false
  private fns = new Set<() => void>()
  addEventListener(_: string, fn: () => void) { this.fns.add(fn) }
  removeEventListener(_: string, fn: () => void) { this.fns.delete(fn) }
  set(hidden: boolean) { this.hidden = hidden; for (const f of [...this.fns]) f() }
  get listeners() { return this.fns.size }
}
type Page = Parameters<typeof startPolling>[1]
const asPage = (p: FakePage) => p as unknown as Page

class FakeES implements EventSourceLike {
  static all: FakeES[] = []
  closed = false
  onerror: ((e: unknown) => void) | null = null
  private ls = new Map<string, Array<(e: { data: string }) => void>>()
  constructor(public url: string) { FakeES.all.push(this) }
  addEventListener(type: string, fn: (e: { data: string }) => void) { this.ls.set(type, [...(this.ls.get(type) ?? []), fn]) }
  close() { this.closed = true }
  emit(type: string, data: unknown = {}) { for (const f of this.ls.get(type) ?? []) f({ data: JSON.stringify(data) }) }
  fail() { this.onerror?.(new Event('error')) }
}
const open = (url: string) => new FakeES(url)
const lastES = () => FakeES.all[FakeES.all.length - 1]
const openCount = () => FakeES.all.length

/** Moves the fake clock in small steps, letting awaited checks finish between them */
async function advance(ms: number, step = 100) {
  for (let t = 0; t < ms; t += step) {
    mock.timers.tick(Math.min(step, ms - t))
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }
}

beforeEach(() => { FakeES.all = []; mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 }) })
afterEach(() => { mock.timers.reset() })

// ── switch unset: today's behaviour ───────────────────────────────────────────

test('switch unset: no live source at all (usePolling and liveInterval behave as today)', () => {
  let made = 0
  const make = () => { made++; return {} as LiveSource }
  assert.equal(liveSourceFor(undefined, make), undefined)
  assert.equal(liveSourceFor('', make), undefined)
  assert.equal(liveSourceFor('off', make), undefined)
  assert.equal(liveSourceFor('ON ', make), undefined)
  assert.equal(made, 0)
  assert.ok(liveSourceFor('on', make))
})

test('startPolling without a live source: the old rhythm (3 s for a minute, then 8 s; paused while hidden)', async () => {
  const page = new FakePage()
  const at: number[] = []
  const t0 = Date.now()
  const stop = startPolling(() => { at.push(Date.now() - t0) }, asPage(page))
  await advance(70_000, 500)
  assert.deepEqual(at.slice(0, 3), [POLL_FAST_MS, 2 * POLL_FAST_MS, 3 * POLL_FAST_MS])
  const late = at.filter(t => t > 61_000)
  assert.ok(late.length >= 1 && late[0] - at[at.indexOf(late[0]) - 1] === POLL_SLOW_MS, at.join(','))
  const n = at.length
  page.set(true)
  await advance(60_000, 1000)
  assert.equal(at.length, n, 'nothing while hidden')
  page.set(false)
  await advance(10)
  assert.equal(at.length, n + 1, 'checks at once when shown')
  stop()
  await advance(30_000, 1000)
  assert.equal(at.length, n + 1)
  assert.equal(page.listeners, 0)
})

test('liveInterval with the switch unset is setInterval: every ms, hidden or not, until stopped', async () => {
  let n = 0
  const p = liveInterval(() => { n++ }, 3000, undefined)
  await advance(9000, 500)
  assert.equal(n, 3)
  p.stop()
  await advance(9000, 500)
  assert.equal(n, 3)
})

// ── the stream ────────────────────────────────────────────────────────────────

test('the stream opens on the first listener, is up on hello, passes job events, closes with the last listener', async () => {
  const page = new FakePage()
  const live = createLiveStream({ open, page: asPage(page) })
  assert.equal(openCount(), 0, 'nothing until someone listens')
  const got: unknown[] = []
  const off1 = live.subscribe(e => got.push(e))
  const off2 = live.subscribe(() => {})
  assert.equal(openCount(), 1, 'one stream per tab, whatever the number of listeners')
  assert.equal(lastES().url, '/api/events')
  assert.equal(live.up(), false)
  lastES().emit('hello')
  assert.equal(live.up(), true)
  assert.deepEqual(got, [null], 'told when it came up')
  lastES().emit('job', { id: J, kind: 'render', status: 'done', clipId: J })
  assert.deepEqual(got[1], { id: J, kind: 'render', status: 'done', clipId: J })
  lastES().emit('job', { nonsense: true })
  assert.equal(got.length, 2, 'garbage ignored')
  off1(); assert.equal(lastES().closed, false)
  off2(); assert.equal(lastES().closed, true)
  assert.equal(live.up(), false)
  assert.equal(page.listeners, 0)
})

test('nothing for 30 s (a buffering proxy, a dead copy): the stream is given up, then tried again later', async () => {
  const page = new FakePage()
  const live = createLiveStream({ open, page: asPage(page) })
  const states: boolean[] = []
  live.subscribe(e => { if (e === null) states.push(live.up()) })
  lastES().emit('hello')
  await advance(WATCHDOG_MS - 1000, 1000)
  lastES().emit('ping')                                   // a ping keeps it alive
  await advance(WATCHDOG_MS - 1000, 1000)
  assert.equal(live.up(), true)
  await advance(2000, 500)
  assert.equal(live.up(), false)
  assert.equal(lastES().closed, true)
  assert.deepEqual(states, [true, false])
  assert.equal(openCount(), 1)
  await advance(30_000, 1000)
  assert.equal(openCount(), 2, 'tried again after 30 s')
})

test('errors: closed at once (no browser retry storm), tried again later and later, at most every 5 min', async () => {
  const page = new FakePage()
  const live = createLiveStream({ open, page: asPage(page) })
  live.subscribe(() => {})
  const gaps: number[] = []
  let last = Date.now()
  for (let i = 0; i < 6; i++) {
    const es = lastES()
    es.fail()
    assert.equal(es.closed, true)
    const before = openCount()
    while (openCount() === before) await advance(1000, 1000)
    gaps.push(Math.round((Date.now() - last) / 1000)); last = Date.now()
  }
  assert.deepEqual(gaps, [30, 60, 120, 240, 300, 300])
})

test('a stream that ran a while and ended (the server closes it every 10 min) is reopened at once', async () => {
  const page = new FakePage()
  const live = createLiveStream({ open, page: asPage(page) })
  live.subscribe(() => {})
  lastES().emit('hello')
  for (let i = 0; i < 20; i++) { await advance(14_000, 2000); lastES().emit('ping') }
  lastES().fail()
  await advance(1500, 500)
  assert.equal(openCount(), 2)
})

test('hidden tab: the stream is closed; shown again: reopened', async () => {
  const page = new FakePage()
  const live = createLiveStream({ open, page: asPage(page) })
  live.subscribe(() => {})
  lastES().emit('hello')
  page.set(true)
  assert.equal(lastES().closed, true)
  assert.equal(live.up(), false)
  await advance(600_000, 10_000)
  assert.equal(openCount(), 1, 'nothing opened while hidden')
  page.set(false)
  assert.equal(openCount(), 2)
})

// ── pollers paced by the stream ───────────────────────────────────────────────

/** A live source the test drives by hand */
function manualLive() {
  let isUp = false
  const fns = new Set<(e: unknown) => void>()
  const src: LiveSource = { up: () => isUp, subscribe: fn => { fns.add(fn as never); return () => { fns.delete(fn as never) } } }
  return {
    src,
    setUp(v: boolean) { isUp = v; for (const f of [...fns]) f(null) },
    event() { for (const f of [...fns]) f({ id: J, kind: 'render', status: 'done' }) },
    get listeners() { return fns.size },
  }
}

test('stream up: checks only every 30 s; an event checks at once (and once more 3 s later); a drop goes back to polling at once', async () => {
  const page = new FakePage()
  const live = manualLive()
  const at: number[] = []
  const t0 = Date.now()
  const stop = startPolling(() => { at.push(Date.now() - t0) }, asPage(page), Date.now, live.src)
  live.setUp(true)
  await advance(65_000, 500)
  // the first check was already planned at 3 s; then every 30 s
  assert.deepEqual(at, [3000, 3000 + LIVE_FALLBACK_MS, 3000 + 2 * LIVE_FALLBACK_MS])
  at.length = 0
  live.event()
  await advance(5000, 100)
  assert.equal(at.length, 2, at.join(','))
  assert.ok(at[0] - 65_000 <= 500, 'right after the event')
  assert.ok(Math.abs(at[1] - at[0] - POLL_FAST_MS) <= 100, 'a follow-up 3 s later (the row may change just after the job)')
  at.length = 0
  live.setUp(false)
  await advance(100, 100)
  assert.equal(at.length, 1, 'checks at once when the stream drops')
  await advance(8000, 500)
  assert.equal(at.length, 2, 'then the normal rhythm (slow: past the first minute)')
  stop()
  assert.equal(live.listeners, 0)
})

test('many events in a burst make one check; an event during a check makes one more after it', async () => {
  const live = manualLive()
  live.setUp(true)
  let n = 0
  let release!: () => void
  const stop = startLivePaced({
    run: () => { n++; return n === 1 ? new Promise<void>(r => { release = r }) : undefined },
    delay: () => 3000,
    live: live.src,
  })
  for (let i = 0; i < 10; i++) live.event()
  await advance(400, 100)
  assert.equal(n, 1)
  live.event()                           // while the first check is still running
  release()
  await advance(1000, 100)
  assert.equal(n, 2)
  stop()
})

test('liveInterval with a live source: 30 s while up, at once on an event', async () => {
  const live = manualLive()
  live.setUp(true)
  let n = 0
  const p = liveInterval(() => { n++ }, 3000, live.src)
  await advance(29_000, 1000)
  assert.equal(n, 0)
  await advance(2000, 1000)
  assert.equal(n, 1)
  live.event()
  await advance(500, 100)
  assert.equal(n, 2)
  p.stop()
  live.event()
  await advance(60_000, 1000)
  assert.equal(n, 2)
})

test('parseLiveEvent reads only well-formed events', () => {
  assert.deepEqual(parseLiveEvent(JSON.stringify({ id: J, kind: 'render', status: 'done', pct: 40, clipId: J })), { id: J, kind: 'render', status: 'done', pct: 40, clipId: J })
  assert.equal(parseLiveEvent('x'), null)
  assert.equal(parseLiveEvent(JSON.stringify({ id: 'x', kind: 'render', status: 'done' })), null)
  assert.equal(parseLiveEvent(JSON.stringify({ id: J, kind: 1, status: 'done' })), null)
})
