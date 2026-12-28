import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installOffset, removeOffset, offsetOf, setNativeTime, originalSrcOf, stillShowable, exactFrameFor, setExactFrame, type OffsetState } from './copySource'

/** A stand-in for a <video>: its own file time, clamped to its length, as a browser does */
class FakeVideo {
  t = 0
  len = 60
  dataset: Record<string, string> = {}
  currentSrc = ''
  src = ''
  get currentTime() { return this.t }
  set currentTime(v: number) { this.t = Math.max(0, Math.min(this.len, v)) }
  get duration() { return this.len }
}

const piece = (over: Partial<OffsetState> = {}): OffsetState => ({ offsetS: 120, endS: 180, durationS: 3600, pendingS: null, ...over })

test('no offset installed (COPY_MODE unset): the element is untouched', () => {
  const v = new FakeVideo()
  v.currentTime = 30
  assert.equal(v.currentTime, 30)
  assert.equal(offsetOf(v), null)
  assert.equal(Object.getOwnPropertyDescriptor(v, 'currentTime'), undefined)
})

test('on a piece: reading and setting are in the original\'s seconds (piece 0 = start_ms)', () => {
  const v = new FakeVideo()
  installOffset(v, piece())
  v.currentTime = 125.5
  assert.equal(v.t, 5.5)                 // the file itself is at 5.5 s
  assert.equal(v.currentTime, 125.5)     // everyone else sees the original's time: captions stay in sync
  assert.equal(v.duration, 3600)         // and the original's length
  v.t = 59.999
  assert.ok(Math.abs(v.currentTime - 179.999) < 1e-9)
})

test('a time set outside the piece goes to onOutside (the hook swaps), the file is not moved', () => {
  const v = new FakeVideo()
  const asked: number[] = []
  installOffset(v, piece({ onOutside: s => asked.push(s) }))
  v.currentTime = 130
  v.currentTime = 30
  v.currentTime = 180     // (end exclusive: the next piece's)
  assert.deepEqual(asked, [30, 180])
  assert.equal(v.t, 10)
})

test('while a swap loads, reads give the time it goes to (never the new file\'s 0), and a new seek replaces it', () => {
  const v = new FakeVideo()
  const s = piece({ pendingS: 140 })
  installOffset(v, s)
  v.t = 0
  assert.equal(v.currentTime, 140)
  v.currentTime = 150
  assert.equal(s.pendingS, 150)
  assert.equal(v.t, 0)
})

test('removing the offset gives back the element\'s own times', () => {
  const v = new FakeVideo()
  installOffset(v, piece())
  removeOffset(v)
  v.currentTime = 30
  assert.equal(v.t, 30)
  assert.equal(v.currentTime, 30)
  assert.equal(v.duration, 60)
  assert.equal(offsetOf(v), null)
})

test('updating the offset (piece to piece) keeps one set of accessors; setNativeTime moves the file itself', () => {
  const v = new FakeVideo()
  installOffset(v, piece())
  installOffset(v, piece({ offsetS: 180, endS: 240 }))
  setNativeTime(v, 2)
  assert.equal(v.currentTime, 182)
})

test('helper players load the original even while a piece plays', () => {
  const v = new FakeVideo()
  v.currentSrc = 'https://r2/piece.mp4'
  assert.equal(originalSrcOf(v as never), 'https://r2/piece.mp4')
  v.dataset.copyOriginal = 'https://r2/original.mp4'
  assert.equal(originalSrcOf(v as never), 'https://r2/original.mp4')
})

test('exact frame: shown only paused, settled, on a piece, after the still has seeked to the same moment', () => {
  const ok = { paused: true, seeking: false, scrubbing: false, onPiece: true, mainS: 125.5, stillS: 125.5, stillSeeking: false, stillReady: true }
  assert.equal(stillShowable(ok), true)
  assert.equal(stillShowable({ ...ok, paused: false }), false)
  assert.equal(stillShowable({ ...ok, seeking: true }), false)
  assert.equal(stillShowable({ ...ok, scrubbing: true }), false)
  assert.equal(stillShowable({ ...ok, onPiece: false }), false)      // the original itself is showing: already exact
  assert.equal(stillShowable({ ...ok, stillSeeking: true }), false)  // never a frame before 'seeked'
  assert.equal(stillShowable({ ...ok, stillReady: false }), false)
  assert.equal(stillShowable({ ...ok, stillS: 125.4 }), false)       // never a wrong frame
  const main = {}
  assert.equal(exactFrameFor(main), null)
  const still = {} as HTMLVideoElement
  setExactFrame(main, still)
  assert.equal(exactFrameFor(main), still)
  setExactFrame(main, null)
  assert.equal(exactFrameFor(main), null)
  assert.equal(exactFrameFor(null), null)
})

test('a swap\'s file has loaded (readyState ≥ 1, other "loaded" listeners running): their seek to the clip start is ignored', () => {
  const v = Object.assign(new FakeVideo(), { readyState: 0 })
  const s = piece({ pendingS: 140 })
  installOffset(v, s)
  v.currentTime = 150          // (the user, while it loads)
  v.readyState = 1
  v.currentTime = 0            // (useSync's onLoaded, during the same dispatch)
  assert.equal(s.pendingS, 150)
})
