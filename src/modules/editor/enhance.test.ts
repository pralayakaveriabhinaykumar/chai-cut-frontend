import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choiceNow, agree, askBeforeStep, askBeforeStrength, sameChoice, suggestedOf, type EnhanceStep } from './enhance'

const step = (id: string, suggested: boolean, why: string | null = null): EnhanceStep => ({ id, name: id, says: '', suggested, why })
const LEVELS = ['light', 'normal', 'strong'].map(id => ({ id, name: id, says: '' }))

test('asked first only for what is not suggested, with the reason, and once for the same step on the same clip', () => {
  assert.equal(askBeforeStep('sound:c1', step('a', true)), null)
  assert.deepEqual(askBeforeStep('sound:c1', step('b', false, 'It is quiet already.')), { why: 'It is quiet already.' })
  agree('sound:c1', 'b')
  assert.equal(askBeforeStep('sound:c1', step('b', false)), null)
  assert.ok(askBeforeStep('sound:c1', step('c', false)))
  assert.ok(askBeforeStep('sound:c2', step('b', false)))                 // another clip
  assert.ok(askBeforeStep('video:c1', step('b', false)))                 // another tool
})

test('a strength is asked about only above the suggested one', () => {
  assert.equal(askBeforeStrength('s:1', LEVELS, 'normal', 'light'), false)
  assert.equal(askBeforeStrength('s:1', LEVELS, 'normal', 'normal'), false)
  assert.equal(askBeforeStrength('s:1', LEVELS, 'normal', 'strong'), true)
  agree('s:1', 'strength:strong')
  assert.equal(askBeforeStrength('s:1', LEVELS, 'normal', 'strong'), false)
})

test('what is picked below starts from what the clip has, and carries nothing else of that version (its stretch, its file)', () => {
  const version = { id: 'v', steps: ['a'], strength: 'strong', start_ms: 0, end_ms: 9 }
  assert.deepEqual(choiceNow(version, 'normal'), { steps: ['a'], strength: 'strong' })
  assert.deepEqual(choiceNow(null, 'normal'), { steps: [], strength: 'normal' })
})

test('the suggested steps are the main button’s, and the same choice is known whatever its order', () => {
  assert.deepEqual(suggestedOf([step('a', true), step('b', false), step('c', true)], 'normal'), { steps: ['a', 'c'], strength: 'normal' })
  assert.ok(sameChoice({ steps: ['a', 'c'], strength: 'normal' }, { steps: ['c', 'a'], strength: 'normal' }))
  assert.ok(!sameChoice({ steps: ['a'], strength: 'normal' }, { steps: ['a'], strength: 'strong' }))
  assert.ok(!sameChoice({ steps: ['a'], strength: 'normal' }, { steps: ['b'], strength: 'normal' }))
  assert.ok(!sameChoice(null, null))
})
