import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeEventsHandler } from './liveStream'
import { createLiveHub } from './liveHub'

const A = 'aaaaaaaa-2222-4333-8444-555555555555'
const J = 'eeeeeeee-2222-4333-8444-555555555555'
const C = 'dddddddd-2222-4333-8444-555555555555'
const lookup = { byVideo: async () => null, byClip: async () => null }

/** Reads frames off a streamed body until `n` frames came or the stream ended */
async function readFrames(res: Response, n: number, timeoutMs = 2000): Promise<string[]> {
  const reader = res.body!.getReader()
  const dec = new TextDecoder()
  let buf = ''
  const out: string[] = []
  const end = Date.now() + timeoutMs
  while (out.length < n && Date.now() < end) {
    const r = await Promise.race([reader.read(), new Promise<null>(ok => setTimeout(() => ok(null), end - Date.now()))])
    if (!r || r.done) break
    buf += dec.decode(r.value)
    let i
    while ((i = buf.indexOf('\n\n')) >= 0) { out.push(buf.slice(0, i + 2)); buf = buf.slice(i + 2) }
  }
  reader.releaseLock()
  return out
}

test('switch unset: 204 at once, nothing else looked at (the pages poll as today)', async () => {
  let touched = 0
  const handler = makeEventsHandler({
    enabled: () => false,
    userId: async () => { touched++; return A },
    hub: async () => { touched++; return null },
  })
  const res = await handler(new Request('http://x/api/events'))
  assert.equal(res.status, 204)
  assert.equal(touched, 0)
})

test('signed out: 401', async () => {
  const handler = makeEventsHandler({ enabled: () => true, userId: async () => null, hub: async () => createLiveHub({ lookup }) })
  assert.equal((await handler(new Request('http://x/api/events'))).status, 401)
})

test('no hub (database not listening yet): 503, the tab keeps polling', async () => {
  const handler = makeEventsHandler({ enabled: () => true, userId: async () => A, hub: async () => null })
  assert.equal((await handler(new Request('http://x/api/events'))).status, 503)
})

test('too many tabs for one account: 429', async () => {
  const hub = createLiveHub({ lookup, maxPerUser: 1 })
  hub.open(A, () => {})
  const handler = makeEventsHandler({ enabled: () => true, userId: async () => A, hub: async () => hub })
  assert.equal((await handler(new Request('http://x/api/events'))).status, 429)
})

test('a stream: hello first, pings every heartbeat, its own jobs, closed and freed when the tab goes', async () => {
  const hub = createLiveHub({ lookup })
  const ac = new AbortController()
  const handler = makeEventsHandler({ enabled: () => true, userId: async () => A, hub: async () => hub, heartbeatMs: 50 })
  const res = await handler(new Request('http://x/api/events', { signal: ac.signal }))
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type')!, /^text\/event-stream/)
  assert.match(res.headers.get('cache-control')!, /no-cache/)
  assert.match(res.headers.get('cache-control')!, /no-transform/)
  assert.equal(res.headers.get('x-accel-buffering'), 'no')
  assert.deepEqual(hub.counts(), { total: 1, users: 1 })
  setTimeout(() => { void hub.deliver(JSON.stringify({ id: J, k: 'render', s: 'done', u: A, c: C })) }, 80)
  const frames = await readFrames(res, 3)
  assert.match(frames[0], /^retry: \d+\nevent: hello\n/)
  assert.ok(frames.slice(1).some(f => f.startsWith('event: ping')), frames.join('|'))
  const more = frames.concat(await readFrames(res, 2, 300))
  assert.ok(more.some(f => f.startsWith('event: job') && f.includes('"status":"done"') && !f.includes(A)), more.join('|'))
  ac.abort()
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(hub.counts(), { total: 0, users: 0 })
})

test('a stream ends by itself after its lifetime (the tab opens a new one; the sign-in is checked again)', async () => {
  const hub = createLiveHub({ lookup })
  const handler = makeEventsHandler({ enabled: () => true, userId: async () => A, hub: async () => hub, heartbeatMs: 1000, maxLifeMs: 60 })
  const res = await handler(new Request('http://x/api/events'))
  const reader = res.body!.getReader()
  let done = false
  const end = Date.now() + 1000
  while (!done && Date.now() < end) done = (await reader.read()).done
  assert.equal(done, true)
  assert.deepEqual(hub.counts(), { total: 0, users: 0 })
})
