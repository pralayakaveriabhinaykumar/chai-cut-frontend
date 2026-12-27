import { test } from 'node:test'
import assert from 'node:assert/strict'

// (pure parts only: these tests never connect to a database)
import { stockQueries, remakeShot } from './aiBrollActions'

test('Find stock: the shot\'s English searches, then its subject; never non-English text', () => {
  assert.deepEqual(stockQueries({ queries: ['rupee notes', 'ఉద్యోగం', 'rupee notes'], subject: 'counting money' }), ['rupee notes', 'counting money'])
  assert.deepEqual(stockQueries({ subject: 'dinner cruise' }), ['dinner cruise'])
  assert.deepEqual(stockQueries({}), [])
})

test('Make again: the shot the editor sends is made safe for the worker', () => {
  const s = remakeShot({ said: 'x'.repeat(900), idea: 'customers give up', shot_kind: 'whatever', length_ms: 99999, motion: 'zoom_out', prompt: 'p' })
  assert.equal(s.said.length, 400)
  assert.equal(s.kind, 'person_situation')
  assert.equal(s.length_ms, 3500)
  assert.equal(s.motion, 'zoom_out')
  assert.equal(s.indian, true)
  assert.equal(remakeShot({ said: 's', shot_kind: 'named_place', length_ms: 10 }).kind, 'named_place')
  assert.equal(remakeShot({ said: 's', length_ms: 10 }).length_ms, 1500)
})
