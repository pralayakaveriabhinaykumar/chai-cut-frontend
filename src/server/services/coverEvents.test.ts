import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choiceEvents, cleanStyle } from './coverEvents'

test('a saved choice says which cover was picked, and which was changed for the first time', () => {
  // (the first pick, and a change on it)
  assert.deepEqual(choiceEvents(null, { style: 103, custom: {} }), [{ style: 103, event: 'picked' }])
  assert.deepEqual(choiceEvents({ style: 103, custom: {} }, { style: 103, custom: { 103: { o: {}, items: [] } } as never }), [{ style: 103, event: 'edited' }])
  // (more changes on it later, and the same pick saved again: nothing new)
  assert.deepEqual(choiceEvents({ style: 103, custom: { 103: { o: {}, items: [] } } as never }, { style: 103, custom: { 103: { o: { t: { dx: 4 } }, items: [] } } as never }), [])
  // (another cover picked)
  assert.deepEqual(choiceEvents({ style: 103, custom: {} }, { style: 107, custom: {} }), [{ style: 107, event: 'picked' }])
  assert.deepEqual(choiceEvents({ style: 103, custom: {} }, { style: null, custom: {} }), [])
})

test('only a painted cover\'s style is logged', () => {
  assert.equal(cleanStyle(104), 104)
  assert.equal(cleanStyle(3), null)
  assert.equal(cleanStyle('104'), null)
  assert.equal(cleanStyle(104.5), null)
})
