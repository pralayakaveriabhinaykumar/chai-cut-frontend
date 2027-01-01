import { test } from 'node:test'
import assert from 'node:assert/strict'

// (pure parts only: these tests never connect to a database)
import { stockQueries, remakeShot, droppedOf } from './aiBrollActions'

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

test('Not shown: only dropped shots, with their last reason; odd records give nothing', () => {
  const record = { v: 1, shots: [
    { id: 's1', outcome: 'laid', idea: 'a market', events: [] },
    { id: 's2', outcome: 'dropped', start_ms: 7300, idea: 'a worried mother', events: [{ step: 'check', action: 'fix', why: 'text' }, { step: 'check', action: 'drop', why: 'picture 2 refused: text' }] },
    { id: 'x1', outcome: 'dropped', idea: 'low', events: [{ step: 'plan', action: 'drop', why: 'the Spotter scored it 1' }] },
  ] }
  assert.deepEqual(droppedOf(record), [
    { id: 's2', at_ms: 7300, idea: 'a worried mother', step: 'check', why: 'picture 2 refused: text' },
    { id: 'x1', idea: 'low', step: 'plan', why: 'the Spotter scored it 1' },
  ])
  assert.deepEqual(droppedOf(null), [])
  assert.deepEqual(droppedOf({ shots: 'x' }), [])
  assert.deepEqual(droppedOf({ shots: [null, 3, { outcome: 'dropped' }] }), [{ id: '', idea: '', step: '', why: '' }])
})

test('a real moment stays a real moment for Make again (never an AI picture of a real person)', () => {
  assert.equal(remakeShot({ shot_kind: 'real_moment', said: 's' }).kind, 'real_moment')
  assert.equal(remakeShot({ shot_kind: 'odd', said: 's' }).kind, 'person_situation')
})

test('a graphic stays a graphic for Make again (it is changed in the Graphic panel)', () => {
  assert.equal(remakeShot({ shot_kind: 'graphic', said: 's' }).kind, 'graphic')
})

test('9.4 (NEXT_PUBLIC_BROLL_SHARED): Make again tells the worker the shot\'s size (a half is framed close); off: as before', async () => {
  const { remakeShot } = await import('./aiBrollActions')
  const shot = { said: 'a farmer ploughs', idea: 'a plough in a field', shot_kind: 'concrete', size: 'half' }
  assert.ok(!('size' in remakeShot(shot)))
  process.env.NEXT_PUBLIC_BROLL_SHARED = 'on'
  try {
    assert.equal((remakeShot(shot) as { size?: string }).size, 'half')
    assert.equal((remakeShot({ ...shot, size: 'full' }) as { size?: string }).size, 'full')
    assert.ok(!('size' in remakeShot({ ...shot, size: 'huge' })))
  } finally { delete process.env.NEXT_PUBLIC_BROLL_SHARED }
})
