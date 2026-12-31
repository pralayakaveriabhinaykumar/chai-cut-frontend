import { test } from 'node:test'
import assert from 'node:assert/strict'
import { highlightAnswer, highlightSays } from './highlight'
import { toggled } from '../../app/pro-edit/highlightPick'

const B = { questions: [{ id: 'main', choices: [{ say: 'A' }] }, { id: 'highlight', picked: ['c2s1'], choices: [{ say: 'The ribbon', shot: 'c1s2' }, { say: 'Kids', shot: 'c2s1' }, { say: 'You choose' }] }] }
test('only shots that were shown go to the worker; nothing sent is nothing, an empty list is "You choose"', () => {
  assert.deepEqual([highlightAnswer(B, { highlight: ['c2s1', 'x', 'c1s2', 'c1s2'] }), highlightAnswer(B, {}), highlightAnswer(B, null), highlightAnswer(B, { highlight: 'c1s2' }), highlightAnswer(B, { highlight: [] }), highlightAnswer(B, { highlight: ['x', { a: 1 }] })],
    [{ highlight: ['c1s2', 'c2s1'] }, {}, {}, {}, { highlight: [] }, {}])
  assert.deepEqual([highlightAnswer({ questions: [] }, { highlight: ['c1s2'] }), highlightAnswer(null, { highlight: ['c1s2'] })], [{}, {}])
})
test('what they chose, in the chat afterwards: with what was still tapped from the plan before', () => {
  assert.deepEqual([highlightSays(B, { highlight: ['c1s2'] }), highlightSays(B, {}), highlightSays(B, { highlight: [] }), highlightSays({ questions: [] }, {})], [['The ribbon'], ['Kids'], [], []])
})
test('a tap puts one in or takes it out', () => {
  assert.deepEqual([toggled([], 'a'), toggled(['a'], 'b'), toggled(['a', 'b'], 'a'), toggled(['a'], 'a')], [['a'], ['a', 'b'], ['b'], []])
})
