import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chosenFootage, isSound, maxMinutes, tooMuchFootage } from './footageLimit'

// PRO_EDIT_MAX_MINUTES (the worker's jobs/footage_limit.ts says the same sentences: keep them in step)
const min = (m: number, s = 0) => ({ ms: (m * 60 + s) * 1000 })
const says = (x: string) => `Your footage is ${x} long and one Pro edit takes up to 10 minutes. Use Make my clips first, then Pro edit the best clip.`
test('the setting: a number of minutes; not set, 0 or not a number is no limit', () => {
  assert.deepEqual([undefined, '', ' ', '0', '-5', 'ten', '10', ' 7.5 '].map(maxMinutes), [null, null, null, null, null, null, 10, 7.5])
  assert.equal(tooMuchFootage([min(600)], null), null)
})
test('the sum of the clips against the limit, said in words that never contradict each other', () => {
  assert.equal(tooMuchFootage([min(10)], 10), null)
  assert.equal(tooMuchFootage([{ ms: 600_900 }], 10), null, 'a part of a second is not over')
  assert.equal(tooMuchFootage([min(10, 1)], 10), says('10 minutes 1 second'))
  assert.equal(tooMuchFootage([min(4), min(4), min(4, 30)], 10), says('12 minutes'))
  assert.equal(tooMuchFootage([min(62)], 10), says('1 hour 2 minutes'))
  assert.equal(tooMuchFootage([min(120)], 10), says('2 hours'))
  assert.match(tooMuchFootage([min(60, 20)], 60)!, /is 1 hour 20 seconds long and one Pro edit takes up to 1 hour\./)
})
test('a length not known yet adds nothing; what is known may be too much already', () => {
  assert.equal(tooMuchFootage([{ ms: null }, { ms: undefined }, min(9)], 10), null)
  assert.equal(tooMuchFootage([{ ms: null }, min(11)], 10), says('11 minutes'))
})
test('on the page: only the chosen clips, and the files still going up', () => {
  const videos = [{ id: 'a', duration_ms: 6 * 60_000 }, { id: 'b', duration_ms: 62 * 60_000 }, { id: 'c', duration_ms: null }, { id: 'v', duration_ms: 9 * 60_000, sound: true }]
  assert.equal(tooMuchFootage(chosenFootage(['a', 'c', 'v', 'not in the list'], videos), 10), null)
  assert.equal(tooMuchFootage(chosenFootage(['a'], videos, [min(5)]), 10), says('11 minutes'))
  assert.equal(tooMuchFootage(chosenFootage(['a', 'b'], videos), 10), says('1 hour 8 minutes'))
})
test('a voiceover file is counted apart, against the same number', () => {
  const voice = (m: number) => ({ ...min(m), sound: true })
  assert.equal(tooMuchFootage([min(9), voice(8)], 10), null)
  assert.equal(tooMuchFootage([min(3), voice(14)], 10), 'Your voiceover is 14 minutes long and one Pro edit takes a voiceover of up to 10 minutes. Send a shorter voiceover.')
  assert.equal(tooMuchFootage([min(12), voice(14)], 10), says('12 minutes'))
  assert.deepEqual(['raw/u/1.MP3', 'raw/u/1.m4a', 'raw/u/1.mp4', null].map(isSound), [true, true, false, false])
})
