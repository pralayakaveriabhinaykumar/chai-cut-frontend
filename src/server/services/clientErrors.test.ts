import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanReport, allowed, LIMITS, PER_SENDER, WINDOW_MS } from './clientErrors'

test('a crash report keeps its fields, each cut to its size', () => {
  const r = cleanReport({
    place: 'editor', message: 'x'.repeat(5_000), stack: 'y'.repeat(50_000), path: '/editor/abc', digest: 'd1',
    clipId: '09416935-66bb-4490-9618-b536df2af966', clientVersion: '4ea1f66',
  }, 'Mozilla/5.0 '.repeat(100))
  assert.ok(r)
  assert.equal(r.place, 'editor')
  assert.equal(r.message.length, LIMITS.message)
  assert.equal(r.stack?.length, LIMITS.stack)
  assert.equal(r.userAgent?.length, LIMITS.userAgent)
  assert.equal(r.clipId, '09416935-66bb-4490-9618-b536df2af966')
  assert.equal(r.clientVersion, '4ea1f66')
})

test('anything that is not a report is dropped; a bad clip id is left out', () => {
  assert.equal(cleanReport(null, null), null)
  assert.equal(cleanReport('boom', null), null)
  assert.equal(cleanReport({ place: 'editor' }, null), null)                         // no message
  assert.equal(cleanReport({ place: 'somewhere', message: 'm' }, null), null)        // unknown place
  assert.equal(cleanReport({ place: 'page', message: 'm', clipId: "1' OR 1=1" }, null)?.clipId, null)
})

test('one sender may send PER_SENDER reports in a window, then again after it', () => {
  const t0 = 1_000_000
  for (let i = 0; i < PER_SENDER; i++) assert.equal(allowed('user-a', t0 + i), true)
  assert.equal(allowed('user-a', t0 + 100), false)
  assert.equal(allowed('user-b', t0 + 100), true)                                   // others unaffected
  assert.equal(allowed('user-a', t0 + WINDOW_MS + 1), true)
})
