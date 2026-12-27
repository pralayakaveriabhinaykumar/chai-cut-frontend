import { test } from 'node:test'
import assert from 'node:assert/strict'
import { foundMoods, hookOutOfClip, momentForMood } from './hooks'

// "Change style" (user, 2026-12-09): Heated gave the Funny moment again in a heated look. A mood now
// needs a moment of its own in the clip; none → refused before anything is charged.

const funny = { mood: 'funny', plan: { pieces: [[1, 2]] } }
const heated = { mood: 'heated', plan: { pieces: [[5, 7]] } }
const story = { mood: 'story', plan: { pieces: [[9, 12]] } }

test('the moods found: this moment and the others, once each, known moods only', () => {
  assert.deepEqual(foundMoods(funny, []), ['funny'])
  assert.deepEqual(foundMoods(funny, [heated, story, { mood: 'heated' }, { mood: 'nonsense' }, null]), ['funny', 'heated', 'story'])
  // (the 10 Dec moods count as found too)
  assert.deepEqual(foundMoods({ mood: 'hot_take' }, [{ mood: 'suspense' }, { mood: 'inspiring' }]), ['hot_take', 'suspense', 'inspiring'])
  // (and the 13 Dec ones: savage, mass)
  assert.deepEqual(foundMoods({ mood: 'savage' }, [{ mood: 'mass' }, { mood: 'heated' }]), ['savage', 'mass', 'heated'])
  // (and the 19 Dec ones: prank, reaction, challenge, banter)
  assert.deepEqual(foundMoods({ mood: 'prank' }, [{ mood: 'reaction' }, { mood: 'challenge' }, { mood: 'banter' }]),
    ['prank', 'reaction', 'challenge', 'banter'])
  assert.deepEqual(foundMoods(null, null), [])
})

test('a mood with no moment in the clip: nothing to make', () => {
  assert.equal(momentForMood(funny, [], 'heated'), null)
  assert.equal(momentForMood(funny, [story], 'heated'), null)
})

test('a mood the engine found another moment for: that moment, and where it is in the list', () => {
  assert.deepEqual(momentForMood(funny, [story, heated], 'heated'), { plan: heated, index: 1 })
})

test('back to the mood of this moment: the same moment', () => {
  assert.deepEqual(momentForMood(funny, [heated], 'funny'), { plan: funny, index: null })
})

// Out-of-date hook (2026-12-09): the clip was trimmed after the hook was made and its moment fell out
test('a hook is out of date when any piece of its moment is outside the clip', () => {
  const nani = { mood: 'funny', plan: { pieces: [[71.433333, 72.7], [73.1, 77.1]] } }
  assert.equal(hookOutOfClip(nani, 60, 91955), false) // Nani clip 9db962e3: inside
  const a6 = { mood: 'heated', plan: { pieces: [[259.96, 262.56]] } }
  assert.equal(hookOutOfClip(a6, 5585, 124547), true) // a6ed59cc after its trim: outside
  assert.equal(hookOutOfClip(nani, 72000, 91955), true) // trimmed into the moment
  assert.equal(hookOutOfClip(nani, 71400, 77120), false) // a frame of slack
  assert.equal(hookOutOfClip(null, 0, 1000), false)
  assert.equal(hookOutOfClip({ plan: {} }, 0, 1000), false)
})
