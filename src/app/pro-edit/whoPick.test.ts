import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerOf, countOf, tapped, typedOf } from './whoPick'

test('faces are tapped in and out; "No particular focus" clears them, and a face clears it', () => {
  assert.deepEqual(tapped([], 2, 4), [2])
  assert.deepEqual(tapped([2], 0, 4), [0, 2])
  assert.deepEqual(tapped([0, 2], 2, 4), [0])
  assert.deepEqual(tapped([0], 0, 4), [])
  assert.deepEqual(tapped([0, 2], 4, 4), [4])
  assert.deepEqual(tapped([4], 4, 4), [4])
  assert.deepEqual(tapped([4], 1, 4), [1])
})
test('how many are chosen; all of them is a number too, and no focus is none', () => {
  assert.deepEqual([[], [4], [1], [0, 2], [0, 1, 2, 3]].map(on => countOf(on, 4)), ['', '', '1 person', '2 people', '4 people'])
})
test('one goes to the worker as it always did, several as a list; under a finished reel it is what they would type', () => {
  assert.deepEqual([answerOf([1]), answerOf([0, 2]), answerOf([4])], [1, [0, 2], 4])
  assert.deepEqual([[1], [0, 2], [0, 2, 3], [4]].map(on => typedOf(on, 4)), ['2', '1 and 3', '1, 3 and 4', 'No particular focus'])
})
