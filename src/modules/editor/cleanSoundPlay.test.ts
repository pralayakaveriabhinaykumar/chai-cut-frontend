import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listenGains, playCleaned, stepFor } from './cleanSoundPlay'

class Media extends EventTarget {
  private v = 1; private m = false
  currentTime = 0; playbackRate = 1; paused = true; seeking = false; readyState = 4; src = ''; preload = ''; refuses = false
  get volume() { return this.v } set volume(x) { this.v = x }
  get muted() { return this.m } set muted(x) { this.m = x }
  /** What comes out of the speaker: the element's real level, whatever its accessors say */
  heard() { return this.paused || this.m ? 0 : this.v }
  play() { if (this.refuses) return Promise.reject(new Error('NotAllowedError')); this.paused = false; return Promise.resolve().then(() => { this.dispatchEvent(new Event('play')) }) }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')) }
  removeAttribute() { this.src = '' }
}
const frames: (() => void)[] = []
Object.assign(globalThis, { requestAnimationFrame: (f: () => void) => frames.push(f), cancelAnimationFrame: () => { frames.length = 0 } })
const frame = async () => { for (const f of frames.splice(0)) f(); await Promise.resolve(); await Promise.resolve() }
const file = { url: 'clean', start_ms: 10_000, end_ms: 40_000, before_lufs: -20, after_lufs: -14 }
const setup = () => { const v = new Media(), a = new Media(); v.currentTime = 15; const p = playCleaned(v as never, file, () => a as never); return { v, a, p } }

test('the cleaned sound is heard in place of the video’s, at the same moment', async () => {
  const { v, a } = setup()
  await v.play(); await frame()
  assert.equal(a.currentTime, 5)
  assert.deepEqual([v.heard(), a.heard()], [0, 1])
})

test('what the editor sets and reads is the clip’s sound, whichever is heard', async () => {
  const { v, a } = setup()
  await v.play(); await frame()
  v.volume = 0.4
  assert.deepEqual([v.volume, v.heard(), a.heard()], [0.4, 0, 0.4])
  v.muted = true
  assert.deepEqual([v.muted, v.heard(), a.heard()], [true, 0, 0])
  v.muted = false
  assert.deepEqual([v.muted, a.heard()], [false, 0.4])
})

test('outside the cleaned stretch, and when the file cannot play, the video itself is heard: never silence', async () => {
  const { v, a } = setup()
  await v.play(); await frame()
  v.currentTime = 41; await frame()
  assert.deepEqual([v.heard(), a.heard()], [1, 0])
  const two = setup(); two.a.refuses = true
  await two.v.play(); await frame(); await frame()
  assert.deepEqual([two.v.heard(), two.a.heard()], [1, 0])
})

test('before and after are listened to at the same loudness', async () => {
  const { v, a, p } = setup()
  await v.play(); await frame()
  p.listen('after'); assert.ok(Math.abs(a.heard() - 10 ** (-6 / 20)) < 1e-9); assert.equal(v.heard(), 0)
  p.listen('before'); assert.deepEqual([v.heard(), a.heard()], [1, 0])
  p.listen(null); await frame(); assert.deepEqual([v.heard(), a.heard()], [0, 1])
  assert.deepEqual(listenGains({ before_lufs: -9, after_lufs: -14 }), { before: 10 ** (-5 / 20), after: 1 })
  assert.deepEqual(listenGains({ before_lufs: null, after_lufs: -14 }), { before: 1, after: 1 })
})

test('out of step a little it catches up unheard; a lot, it jumps', () => {
  assert.deepEqual(stepFor(0.005, 1), { jump: false, rate: 1 })
  assert.ok(stepFor(0.05, 1).rate > 1 && stepFor(0.05, 1).rate <= 1.04)
  assert.ok(stepFor(-0.05, 2).rate < 2)
  assert.equal(stepFor(0.3, 1).jump, true)
})

test('started in the press itself: a phone lets sound begin only there', async () => {
  const { v, a, p } = setup()
  const press = v.play(); assert.equal(a.paused, false)                  // (before any event or frame)
  await press
  p.stop()
  assert.equal(Object.getOwnPropertyDescriptor(v, 'play'), undefined)
})

test('taken off, the video is as if it had never been there', async () => {
  const v = new Media(), a = new Media(); v.currentTime = 15
  const p = playCleaned(v as never, { ...file, before_lufs: -9 }, () => a as never)
  await v.play(); await frame()
  v.volume = 0.7
  p.listen('before')
  p.stop()
  assert.deepEqual([v.heard(), v.volume, a.paused], [0.7, 0.7, true])
  assert.equal(Object.getOwnPropertyDescriptor(v, 'volume'), undefined)
})

test('a browser takes a moment to find the place: the video is heard until then, the cleaned sound after it', async () => {
  const { v, a } = setup()
  // as a real element: a seek leaves it unready for a while, and pause() refuses the play() still waiting
  let at = 0, waiting: ((e: Error) => void) | null = null
  Object.defineProperty(a, 'currentTime', { get: () => at, set: (t: number) => { at = t; a.seeking = true; a.readyState = 1 } })
  a.play = () => { a.paused = false; return new Promise<void>((_, no) => { waiting = no }) }
  a.pause = () => { a.paused = true; waiting?.(Object.assign(new Error('stopped'), { name: 'AbortError' })) }
  await v.play(); await frame(); await frame()
  assert.deepEqual([v.heard(), a.heard()], [1, 0])
  a.seeking = false; a.readyState = 4; await frame()
  assert.deepEqual([v.heard(), a.heard()], [0, 1])
})
