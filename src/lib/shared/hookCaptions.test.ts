// Spec 012 (hook needs captions first): the one rule for "does this clip have speech", shared by the editor and the
// server, and the card / after-captions decisions. Run: npx tsx --test src/lib/shared/hookCaptions.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wordsInClip, clipWasRead, captionsState, captionsCard, afterCaptions, NO_SPEECH_MESSAGE, CAPTIONS_FIRST_MESSAGE } from './hookCaptions'

// a clip at 20:46–23:57 of the video, as in the QA clip 2055e9f2
const S = 1246065, E = 1437337
const w = (start_ms: number) => ({ start_ms })

test('words inside the clip: a word counts when it STARTS inside [start, end), on both ends exactly', () => {
  assert.equal(wordsInClip([w(S)], S, E), true)                   // (the first word at the clip's very first ms)
  assert.equal(wordsInClip([w(E - 1)], S, E), true)
  assert.equal(wordsInClip([w(E)], S, E), false)                  // (starts as the clip ends: the next clip's)
  assert.equal(wordsInClip([w(S - 200)], S, E), false)            // (started before, runs into the clip: not counted)
  assert.equal(wordsInClip([], S, E), false)
})

test('a silent clip next to speech: the words around it (the editor\'s wide window) do not count', () => {
  const around = [w(S - 90_000), w(S - 500), w(E), w(E + 60_000)]
  assert.equal(wordsInClip(around, S, E), false)
  assert.equal(wordsInClip([...around, w(S + 1000)], S, E), true)
})

test('was the clip read: the whole video, or a finished captions job that covers the whole clip', () => {
  assert.equal(clipWasRead({ whole: true, jobs: [], start: S, end: E }), true)
  assert.equal(clipWasRead({ whole: false, jobs: [{ start: null, end: null }], start: S, end: E }), true)   // (a whole-video job)
  assert.equal(clipWasRead({ whole: false, jobs: [{ start: S, end: E }], start: S, end: E }), true)
  assert.equal(clipWasRead({ whole: false, jobs: [{ start: S - 5000, end: E + 5000 }], start: S, end: E }), true)
  assert.equal(clipWasRead({ whole: false, jobs: [{ start: S + 1, end: E }], start: S, end: E }), false)     // (misses the first ms)
  assert.equal(clipWasRead({ whole: false, jobs: [{ start: 0, end: S + 60_000 }], start: S, end: E }), false) // (another clip's part)
  assert.equal(clipWasRead({ whole: false, jobs: [], start: S, end: E }), false)
})

test('the clip\'s captions state: words → ok; none and read → no speech; none and never read → captions needed', () => {
  assert.equal(captionsState({ hasWords: true, read: false }), 'ok')
  assert.equal(captionsState({ hasWords: true, read: true }), 'ok')
  assert.equal(captionsState({ hasWords: false, read: true }), 'no_speech')
  assert.equal(captionsState({ hasWords: false, read: false }), 'none')
})

test('the card: enough credits → go with the total; short → how many more; Free plan → plans; credits off → no price', () => {
  assert.deepEqual(captionsCard({ freePlan: false, balance: 100, captionPrice: 12, hookPrice: 3 }), { kind: 'go', total: 15, short: 0 })
  assert.deepEqual(captionsCard({ freePlan: false, balance: 15, captionPrice: 12, hookPrice: 3 }), { kind: 'go', total: 15, short: 0 })   // (exactly enough)
  assert.deepEqual(captionsCard({ freePlan: false, balance: 14, captionPrice: 12, hookPrice: 3 }), { kind: 'short', total: 15, short: 1 })
  assert.deepEqual(captionsCard({ freePlan: false, balance: 0, captionPrice: 12, hookPrice: 3 }), { kind: 'short', total: 15, short: 15 })
  assert.deepEqual(captionsCard({ freePlan: true, balance: 999, captionPrice: 12, hookPrice: 3 }), { kind: 'free', total: null, short: 0 })
  assert.deepEqual(captionsCard({ freePlan: false, balance: null, captionPrice: null, hookPrice: 3 }), { kind: 'go', total: null, short: 0 })
  assert.deepEqual(captionsCard({ freePlan: false, balance: null, captionPrice: 12, hookPrice: 3 }), { kind: 'go', total: 15, short: 0 })  // (balance not loaded yet)
})

test('after "Get captions + make hook": words inside → start the hook; none inside → no speech; failed → its error; never a hook then', () => {
  assert.deepEqual(afterCaptions({ error: null, hasWords: true }), { start: true })
  assert.deepEqual(afterCaptions({ error: null, hasWords: false }), { start: false, message: NO_SPEECH_MESSAGE })
  assert.deepEqual(afterCaptions({ error: 'The captions didn\'t finish.', hasWords: false }), { start: false, message: 'The captions didn\'t finish.' })
  assert.deepEqual(afterCaptions({ error: 'The captions didn\'t finish.', hasWords: true }), { start: false, message: 'The captions didn\'t finish.' })
})

test('the messages say what to do', () => {
  assert.equal(NO_SPEECH_MESSAGE, 'This clip has no speech, so it can\'t get a hook.')
  assert.match(CAPTIONS_FIRST_MESSAGE, /captions first/i)
})
