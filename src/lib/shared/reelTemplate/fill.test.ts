import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillTemplate, onFrames } from './fill'
import { cleanTemplate, type ReelTemplate } from './template'
import { sourceMs } from './timeline'
import type { Moment, Piece, SourceVideo } from './types'

const video = (id: string, duration_ms: number): SourceVideo => ({ id, duration_ms, width: 1920, height: 1080, words: [], cuts: [], faces: [], good: [] })
const template = (kind: string, beats: number[] = []): ReelTemplate => cleanTemplate({ v: 1, duration_ms: 3000, aspect: '9:16', fps: 30, kind,
  slots: [0, 1000, 2000].map(a => ({ start_ms: a, end_ms: a + 1000, layout: 'full', speed: 1, transition_in: { type: 'fade', ms: 200 }, score: 0.9 })),
  texts: [{ start_ms: 100, end_ms: 900, box: [0.2, 0.4, 0.6, 0.1], size: 0.05, score: 0.9 }], captions: { on: true, styles: ['tpl:clean'], position: 'bottom', score: 0.9 }, music: { tempo: 120, beats, score: 1 }, look: {} })!
const fill = (t: ReelTemplate, videos: SourceVideo[], o: object = {}) => { let n = 0; return fillTemplate({ template: t, videos, fps: 30, newId: () => `id${n++}`, ...o }) }

test('talking: the speech runs on through every cut, on the video it was taken from, with its sound', () => {
  const c = fill(template('talking'), [video('short', 2000), video('long', 60_000)])!
  assert.equal(c.video_id, 'long')
  const s = c.save.segments
  assert.equal(s.length, 3)
  for (let i = 1; i < 3; i++) assert.ok(Math.abs(s[i].crop_boxes[0].source_offset_ms - s[i - 1].crop_boxes[0].source_offset_ms - 1000) <= 1)
  assert.ok(s.every(x => x.crop_boxes[0].source_video_id === null))
  assert.equal(c.save.originalSound.muted, false)
})
test('a music reel: separate moments, transitions kept, own sound off', () => {
  const c = fill(template('montage'), [video('a', 60_000)])!
  const at = c.save.segments.map(s => s.crop_boxes[0].source_offset_ms)
  assert.ok(at[1] - at[0] > 1000 && at[2] - at[1] > 1000)
  assert.equal(c.save.transitions.length, 2)
  assert.equal(c.save.originalSound.muted, true)
})
test('the reel\'s text comes as a text to fill in', () => assert.deepEqual(fill(template('montage'), [video('a', 60_000)])!.save.textOverlays.map(t => t.text), ['Your text']))
test('cuts go to the beats of our song, counted from where in it the clip starts', () => {
  const beats = Array.from({ length: 7 }, (_, i) => i * 500)
  const c = fill(template('montage', beats), [video('a', 60_000)], { music: { storage_path: 'm', offset_ms: 10_000, beats: Array.from({ length: 40 }, (_, i) => i * 500 + 100) } })!
  assert.deepEqual(c.save.segments.map(s => s.start_ms), [0, 1100, 2100])
})
test('no video, or one too short for the first piece: no clip', () => {
  assert.equal(fill(template('montage'), []), null)
  assert.equal(fill(template('talking'), [video('a', 300)]), null)
})
test('every part starts on a whole frame of the video, its time rounded down: rounded up, the export loses or doubles a frame', () => {
  const words = [{ start_ms: 1017, end_ms: 1400, text: 'a' }]
  for (const kind of ['talking', 'montage']) for (const fps of [30, 24000 / 1001, 60]) {
    const c = fill(template(kind), [{ ...video('a', 60_000), words }], { fps })!
    const frames = c.save.segments.map(s => { const at = s.crop_boxes[0].source_offset_ms, f = Math.ceil(at * fps / 1000 - 1e-6); assert.equal(at, sourceMs(f, fps)); return f })
    if (kind === 'talking') { const n = Math.round(fps); assert.ok(frames.slice(1).every((f, i) => Math.abs(f - frames[i] - n) <= 1)) }
  }
})
const piece = (start_frame: number, n: number, speed = 1): Piece => ({ slot: 0, start_frame, end_frame: start_frame + n, start_ms: 0, end_ms: 0, speed, transition_in: { type: 'cut', ms: 0 } })
const from = (source_ms: number): Moment => ({ video_id: 'a', source_ms })
const frameOf = (m: Moment) => Math.ceil(m.source_ms * 30 / 1000 - 1e-6) || 0
test('music: moments right after one another share no frame of the video (r13, pieces 13 and 15)', () => {
  const got = onFrames([from(119_766), from(119_000)], [piece(0, 10), piece(10, 23)], [video('a', 200_000)], 30, false).map(frameOf)
  assert.deepEqual(got, [3593, 3570])
})
test('music: a sped-up piece takes its own frames, and the last moment still ends inside the video', () => {
  const got = onFrames([from(0), from(1990), from(3010)], [piece(0, 30, 2), piece(30, 30), piece(60, 30)], [video('a', 4000)], 30, false).map(frameOf)
  assert.deepEqual(got, [0, 60, 90])
})
test('a song measured at half the reel\'s tempo: cuts may fall between its beats too', () => {
  const beats = Array.from({ length: 7 }, (_, i) => i * 500)
  const c = fill(template('montage', beats), [video('a', 60_000)], { music: { storage_path: 'm', beats: Array.from({ length: 40 }, (_, i) => i * 1040 + 520) } })!
  // (its middles: 1040, 2080)
  assert.deepEqual(c.save.segments.map(s => Math.round(s.start_ms / 100)), [0, 10, 21])
})
