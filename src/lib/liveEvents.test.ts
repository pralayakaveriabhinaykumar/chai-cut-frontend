import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseJobNotice, toLiveEvent, sseFrame, isUuid, LIVE_CHANNEL } from './liveEvents'

const ID = '11111111-2222-4333-8444-555555555555'
const V = '22222222-2222-4333-8444-555555555555'

test('the channel name is the one the trigger sends on', () => {
  assert.equal(LIVE_CHANNEL, 'live_updates')
})

test('a job notice from the trigger is read; only ids and status / progress come out', () => {
  const n = parseJobNotice(JSON.stringify({ id: ID, k: 'render', s: 'done', u: V, v: null, c: V, p: null }))
  assert.deepEqual(n, { id: ID, kind: 'render', status: 'done', userId: V, videoId: null, clipId: V, pct: null })
  const e = toLiveEvent(n!)
  assert.deepEqual(e, { id: ID, kind: 'render', status: 'done', clipId: V })
  assert.equal('userId' in e, false, 'the account id never goes to the browser')
})

test('progress is a whole number 0..100', () => {
  const n = parseJobNotice(JSON.stringify({ id: ID, k: 'transcribe', s: 'processing', v: V, p: '42' }))
  assert.equal(n?.pct, 42)
  assert.deepEqual(toLiveEvent(n!), { id: ID, kind: 'transcribe', status: 'processing', videoId: V, pct: 42 })
  assert.equal(parseJobNotice(JSON.stringify({ id: ID, k: 't', s: 'x', p: '420' }))?.pct, null)
  assert.equal(parseJobNotice(JSON.stringify({ id: ID, k: 't', s: 'x', p: 'abc' }))?.pct, null)
})

test('garbage, pings and non-uuid ids are ignored, never thrown', () => {
  assert.equal(parseJobNotice(''), null)
  assert.equal(parseJobNotice('not json'), null)
  assert.equal(parseJobNotice('[]'), null)
  assert.equal(parseJobNotice(JSON.stringify({ ping: 'copy-1' })), null)
  assert.equal(parseJobNotice(JSON.stringify({ id: 'x', k: 'render', s: 'done' })), null)
  // an id that is not a uuid is dropped (never used in a query)
  assert.equal(parseJobNotice(JSON.stringify({ id: ID, k: 'render', s: 'done', v: "x'; drop" }))?.videoId, null)
})

test('isUuid', () => {
  assert.equal(isUuid(ID), true)
  assert.equal(isUuid('nope'), false)
  assert.equal(isUuid(undefined), false)
})

test('an SSE frame is event + one data line + a blank line', () => {
  assert.equal(sseFrame('job', { a: 1 }), 'event: job\ndata: {"a":1}\n\n')
  assert.equal(sseFrame('ping', {}), 'event: ping\ndata: {}\n\n')
})
