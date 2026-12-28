import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PART_MS, partOf, partOnFrames, toSource, backToVideo, type VideoRead } from './source'
import { MAX_CLIP_MS } from '../../trims'
import { cleanTemplate } from './template'
import { fillTemplate } from './fill'
import type { FilledClip } from './fill'

const MIN = 60_000

test('a part is at most one clip long (5 minutes)', () => {
  assert.equal(PART_MS, MAX_CLIP_MS)
})

test('a 4 minute video is used whole', () => {
  assert.deepEqual(partOf(4 * MIN, [{ start_ms: 30_000, end_ms: 40_000, score: 0.9 }]), { from_ms: 0, to_ms: 4 * MIN })
})

test('a 2 hour video: 5 minutes round its best saved moment, inside the video, on whole seconds', () => {
  const p = partOf(120 * MIN, [{ start_ms: 10 * MIN, end_ms: 10 * MIN + 20_000, score: 0.4 }, { start_ms: 61 * MIN, end_ms: 61 * MIN + 30_000, score: 0.95 }])
  assert.equal(p.to_ms - p.from_ms, 5 * MIN)
  assert.ok(p.from_ms <= 61 * MIN && p.to_ms >= 61 * MIN + 30_000, JSON.stringify(p))
  assert.equal(p.from_ms % 1000, 0)
})

test('a best moment near either end: the part stays inside the video', () => {
  assert.deepEqual(partOf(60 * MIN, [{ start_ms: 1000, end_ms: 5000, score: 1 }]), { from_ms: 0, to_ms: 5 * MIN })
  assert.deepEqual(partOf(60 * MIN, [{ start_ms: 59 * MIN, end_ms: 60 * MIN, score: 1 }]), { from_ms: 55 * MIN, to_ms: 60 * MIN })
})

test('none saved: the first 5 minutes; equal scores: the earliest', () => {
  assert.deepEqual(partOf(60 * MIN, []), { from_ms: 0, to_ms: 5 * MIN })
  const p = partOf(60 * MIN, [{ start_ms: 40 * MIN, end_ms: 40 * MIN + 1000, score: 0.5 }, { start_ms: 20 * MIN, end_ms: 20 * MIN + 1000, score: 0.5 }])
  assert.ok(p.from_ms <= 20 * MIN && p.to_ms > 20 * MIN)
})

test('a video of no known length gives an empty part', () => {
  assert.deepEqual(partOf(0, []), { from_ms: 0, to_ms: 0 })
  assert.deepEqual(partOf(Number.NaN, []), { from_ms: 0, to_ms: 0 })
})

test('a part start put on a frame: read at -ss with 3 decimals it lands on that frame, at every frame rate', () => {
  for (const fps of [24000 / 1001, 25, 30000 / 1001, 30, 50, 60]) for (const from of [0, 1000, 61_000, 3_600_001, 7_199_999]) {
    const p = partOnFrames({ from_ms: from, to_ms: from + 5 * MIN }, fps)
    const f = Math.floor(from * fps / 1000 + 1e-6)  // the frame at or before the asked start
    assert.ok(p.from_ms <= from && p.to_ms <= from + 5 * MIN && p.to_ms > p.from_ms, `${fps} ${from}`)
    const seek = Number((p.from_ms / 1000).toFixed(3))
    assert.equal(Math.ceil(seek * fps - 1e-6) + 0, f, `fps ${fps} from ${from}: -ss ${seek}`)
    // the frame is less than 2 ms after the seek: the clip's frames line up with the video's
    assert.ok(f * 1000 / fps - p.from_ms < 2, `${fps} ${from}`)
  }
})

const read: VideoRead = { fps: 30, width: 1080, height: 1920, cuts: [30_000, 60_000, 70_000, 400_000], faces: [{ t_ms: 59_750, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { t_ms: 65_000, x: 0.4, y: 0.2, w: 0.3, h: 0.2 }] }
const words = [{ start_ms: 59_900, end_ms: 60_100, text: 'across' }, { start_ms: 61_000, end_ms: 61_300, text: 'hello' }, { start_ms: 360_100, end_ms: 360_400, text: 'after' }]
const good = [{ start_ms: 50_000, end_ms: 70_000, score: 0.8 }, { start_ms: 400_000, end_ms: 410_000, score: 0.9 }]

test('toSource: times from the part\'s start; what is outside it, or across its start, is left out', () => {
  const s = toSource({ id: 'v1', duration_ms: 20 * MIN }, read, words, good, { from_ms: 60_000, to_ms: 360_000 })
  assert.equal(s.id, 'v1')
  assert.equal(s.duration_ms, 300_000)
  assert.deepEqual([s.width, s.height], [1080, 1920])
  assert.deepEqual(s.words, [{ start_ms: 1000, end_ms: 1300, text: 'hello' }])
  assert.deepEqual(s.cuts, [10_000])                  // 60 000 is the part's own start, not a cut in it
  assert.deepEqual(s.faces, [{ t_ms: 5000, x: 0.4, y: 0.2, w: 0.3, h: 0.2 }])
  assert.deepEqual(s.good, [{ start_ms: 0, end_ms: 10_000, score: 0.8 }])
})

test('toSource: a part asked past the video\'s end ends with the video', () => {
  const s = toSource({ id: 'v1', duration_ms: 100_000 }, read, [], [], { from_ms: 60_000, to_ms: 360_000 })
  assert.equal(s.duration_ms, 40_000)
})

test('toSource does not change what it is given', () => {
  const r = structuredClone(read), w = structuredClone(words), g = structuredClone(good)
  toSource({ id: 'v1', duration_ms: 20 * MIN }, r, w, g, { from_ms: 60_000, to_ms: 360_000 })
  assert.deepEqual([r, w, g], [read, words, good])
})

const box = (vid: string | null, off: number) => ({ id: 'b', slot_index: 0, source_video_id: vid, source_offset_ms: off, keyframes: [{ t_ms: 0, x: 0, y: 0, w: 1, h: 1 }] })
const filled = (): FilledClip => ({
  video_id: 'own',
  save: { segments: [
    { id: 's1', start_ms: 0, end_ms: 1000, layout: 'vertical', sort_order: 0, frame: null, speed: 1, crop_boxes: [box(null, 2000)] },
    { id: 's2', start_ms: 1000, end_ms: 2000, layout: 'vertical', sort_order: 1, frame: null, speed: 1, crop_boxes: [box('other', 500)] },
  ], transitions: [], textOverlays: [], audioTracks: [], overlays: [], filters: { brightness: 100, contrast: 100, saturation: 100 }, captionStyle: {}, originalSound: { volume: 1, muted: true }, brand: null },
  notes: [],
} as unknown as FilledClip)

test('backToVideo: the clip\'s own video counts from the clip\'s start (unchanged); another video gets its part\'s start added', () => {
  const parts = [{ video_id: 'own', from_ms: 60_000, to_ms: 360_000 }, { video_id: 'other', from_ms: 90_000, to_ms: 390_000 }]
  const done = backToVideo(filled(), parts)
  assert.equal(done.save.segments[0].crop_boxes[0].source_offset_ms, 2000)
  assert.equal(done.save.segments[1].crop_boxes[0].source_offset_ms, 90_500)
})

test('backToVideo does not change the clip it is given, and refuses a video with no part', () => {
  const f = filled(), before = JSON.stringify(f)
  backToVideo(f, [{ video_id: 'own', from_ms: 0, to_ms: 1 }, { video_id: 'other', from_ms: 5, to_ms: 6 }])
  assert.equal(JSON.stringify(f), before)
  assert.throws(() => backToVideo(filled(), [{ video_id: 'own', from_ms: 0, to_ms: 1 }]), /other/)
})

// --- the whole way, with parts not starting at 0 (the Stage 2 acceptance check in test/stage2 runs this on the real templates)
const tpl = cleanTemplate({ v: 1, duration_ms: 12_000, aspect: '9:16', fps: 30, kind: 'montage',
  slots: Array.from({ length: 12 }, (_, i) => ({ start_ms: i * 1000, end_ms: (i + 1) * 1000, layout: 'full', speed: 1, transition_in: { type: 'cut', ms: 0 }, score: 1 })),
  texts: [], captions: { on: false }, music: {}, look: {} })!
const faces = (n: number) => Array.from({ length: n }, (_, i) => ({ t_ms: i * 250, x: 0.4, y: 0.3, w: 0.2, h: 0.15 }))

test('the whole way: every picture of each video comes from inside its own part, at 23.976, 25, 50 and 60 fps', () => {
  for (const fps of [24000 / 1001, 25, 50, 60]) {
    const parts = [{ video_id: 'a', ...partOnFrames({ from_ms: 3_600_000, to_ms: 3_900_000 }, fps) }, { video_id: 'b', ...partOnFrames({ from_ms: 61_000, to_ms: 67_000 }, fps) }]
    const r = (len: number): VideoRead => ({ fps, width: 1080, height: 1920, cuts: [], faces: faces(len / 250) })
    const videos = [toSource({ id: 'a', duration_ms: 7_200_000 }, r(7_200_000), [], [], parts[0]), toSource({ id: 'b', duration_ms: 70_000 }, r(70_000), [], [], parts[1])]
    let n = 0
    const f = fillTemplate({ template: tpl, videos, fps, newId: () => `i${n++}` })!
    const done = backToVideo(f, parts)
    for (const s of done.save.segments) for (const b of s.crop_boxes) {
      const vid = b.source_video_id ?? done.video_id, p = parts.find(x => x.video_id === vid)!
      const used = (s.end_ms - s.start_ms) * (s.speed ?? 1)
      // own video: from the clip's start (= its part's start); another: that video's whole time
      const whole = b.source_video_id ? b.source_offset_ms : p.from_ms + b.source_offset_ms
      assert.ok(whole >= p.from_ms && whole + used <= p.to_ms + 1, `fps ${fps}: ${vid} ${whole}..${whole + used} outside ${p.from_ms}..${p.to_ms}`)
    }
  }
})

test('the whole way, a 25 and a 30 fps video in one clip: each ends before its own video\'s end', () => {
  const parts = [{ video_id: 'a', ...partOnFrames({ from_ms: 0, to_ms: 7000 }, 25) }, { video_id: 'b', ...partOnFrames({ from_ms: 20_000, to_ms: 26_000 }, 30) }]
  const videos = [
    toSource({ id: 'a', duration_ms: 7000 }, { fps: 25, width: 1080, height: 1920, cuts: [], faces: [] }, [], [], parts[0]),
    toSource({ id: 'b', duration_ms: 26_000 }, { fps: 30, width: 1920, height: 1080, cuts: [], faces: [] }, [], [], parts[1]),
  ]
  let n = 0
  const done = backToVideo(fillTemplate({ template: tpl, videos, fps: 25, newId: () => `i${n++}` })!, parts)
  const len = { a: 7000, b: 26_000 } as Record<string, number>
  assert.ok(done.save.segments.length >= 2)
  for (const s of done.save.segments) for (const b of s.crop_boxes) {
    const vid = b.source_video_id ?? done.video_id, p = parts.find(x => x.video_id === vid)!
    const whole = b.source_video_id ? b.source_offset_ms : p.from_ms + b.source_offset_ms
    assert.ok(whole + (s.end_ms - s.start_ms) * (s.speed ?? 1) <= len[vid], `${vid} runs to ${whole + (s.end_ms - s.start_ms)} of ${len[vid]}`)
  }
})
