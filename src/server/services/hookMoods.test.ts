import { test } from 'node:test'
import assert from 'node:assert/strict'
import { burstOn, foundMoods, hookMinMs, isQuestion, startLater, hookOutOfClip, hookRisks, momentForMood, nextChoice } from './hooks'

// "Change style" (user, 2026-12-09): Heated gave the Funny moment again in a heated look. A mood now
// needs a moment of its own in the clip; none → refused before anything is charged.

const funny = { mood: 'funny', plan: { pieces: [[1, 2]] } }
const heated = { mood: 'heated', plan: { pieces: [[5, 7]] } }
const story = { mood: 'story', plan: { pieces: [[9, 12]] } }
const now = (trim_ranges: unknown = null, end_ms = 60_000) => ({ start_ms: 0, end_ms, trim_ranges })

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

const asBurst = <T extends { plan: object }>(h: T) => ({ ...h, plan: { ...h.plan, burst: { type: 'burst' } } })

test('a mood with no moment in the clip: nothing to make', () => {
  assert.equal(momentForMood(funny, [], 'heated', now()), null)
  assert.equal(momentForMood(funny, [story], 'heated', now()), null)
})

test('a mood the engine found another moment for: that moment, and where it is in the list', () => {
  assert.deepEqual(momentForMood(funny, [story, heated], 'heated', now()), { plan: heated, index: 1 })
})

test('back to the mood of this moment: the same moment', () => {
  assert.deepEqual(momentForMood(funny, [heated], 'funny', now()), { plan: funny, index: null })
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

test('what a hook says about a real person reaches the panel; other hooks have none', () => {
  assert.deepEqual(hookRisks({ mood: 'story', plan: { pieces: [[1, 2]], burst: { risks: ['Mocks a real star', ' ', 7] } } }), ['Mocks a real star'])
  for (const p of [null, funny, { plan: { burst: {} } }]) assert.deepEqual(hookRisks(p), [])
})

test('Try another passes over a burst the user has trimmed out since; today\'s hook is offered as before', () => {
  assert.equal(nextChoice([heated, story], 0, now([[6000, 8000]])), 0)
  const [heated_, story_] = [asBurst(heated), asBurst(story)]
  assert.equal(nextChoice([heated_, story_], 0, now()), 0)
  assert.equal(nextChoice([heated_, story_], 0, now([[6000, 8000]])), 1)
  assert.equal(nextChoice([heated_, story_], 0, now([[7000, 8000]])), 0)            // (touching)
  assert.equal(nextChoice([heated_, story_], 1, now([[9000, 9500]])), -1)
  assert.equal(nextChoice([null, story_], 0, now()), 1)                                 // (tried already, and it did not come out well)
})

test('the question is told from an ordinary "no hook"', () => {
  assert.equal(isQuestion('none', 'question: few exciting moments (1 good)'), true)
  for (const [s, e] of [['none', 'the best-ranked moment: weak'], ['none', null], ['ready', 'question: x'], ['failed', 'question: x']] as const) assert.equal(isQuestion(s, e), false)
})

test('start later says how much of the start goes, and is no ordinary hook', () => {
  assert.deepEqual(startLater({ mood: 'story', plan: { pieces: [], burst: { type: 'start_later', cut_ms: 4200.4, first_words: 'the first words' } } }), { cut_ms: 4200, first_words: 'the first words', done: false })
  for (const p of [null, funny, { plan: { pieces: [[1, 2]], burst: { type: 'burst' } } }, { plan: { burst: { type: 'start_later', cut_ms: 0 } } }]) assert.equal(startLater(p), null)
  assert.equal(burstOn({}), false)
})

test('the 15 s limit goes only with the new hook switched on', () => {
  assert.equal(hookMinMs({}), 15_000)
  assert.equal(hookMinMs({ HOOK_BURST: 'on' }), 0)
})

test('a stored burst is made only at the length its clip gets now', () => {
  const burst = (length: number, at = 40) => ({ mood: 'heated', plan: { pieces: [[at, at + length]], length, burst: { type: 'burst', hand_over: 0.35 } } })
  assert.equal(nextChoice([burst(4.6)], 0, now()), 0)
  assert.equal(nextChoice([burst(4.6)], 0, now([[0, 35_000]])), -1)             // (25 s are left: 3 s at most)
  assert.equal(nextChoice([burst(4.6), burst(2.5)], 0, now(null, 25_000)), 1)
  assert.equal(nextChoice([burst(1.5)], 0, now()), -1)
  assert.equal(nextChoice([burst(2.5)], 0, now()), 0)                             // (a hook ends when its line ends: the worker makes it, so it is offered)
  assert.deepEqual([nextChoice([burst(5.1)], 0, now()), nextChoice([burst(5.4)], 0, now())], [0, -1])      // (half a second over for a sentence that has to be whole)
  assert.equal(nextChoice([heated], 0, now(null, 25_000)), 0)                    // (today's hook has no such rule)
  assert.equal(momentForMood(burst(4.6), [], 'heated', now(null, 25_000)), null)
})

test('Change style takes a spare of the mood when the first was trimmed out', () => {
  const spare = asBurst({ mood: 'heated', plan: { pieces: [[20, 22]] } }), first = asBurst(heated)
  assert.deepEqual(momentForMood(funny, [first, spare], 'heated', now([[6000, 8000]])), { plan: spare, index: 1 })
  assert.deepEqual(momentForMood(first, [spare], 'heated', now([[6000, 8000]])), { plan: spare, index: 0 })
  assert.deepEqual(momentForMood(funny, [heated, spare], 'heated', now([[6000, 8000]])), { plan: heated, index: 0 })      // (today's hook: as before)
})
