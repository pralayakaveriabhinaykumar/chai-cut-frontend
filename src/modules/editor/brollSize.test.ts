// B-roll v2 task 9.4: one tap full screen ↔ half screen on an AI B-roll (brollSize.ts). Run: npx tsx --test src/modules/editor/brollSize.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import type { SegmentLocal } from '@chai-cut/shared'
import { sizeOf, toHalf, toFull, around, halfView, HALF_BAND } from './brollSize'

const MAIN = 'main-video'
const box = (id: string, slot: number, video: string | null, offset = 0) => ({ id, slot_index: slot, source_video_id: video, source_offset_ms: offset, image_path: null, image_motion: null, volume: 1, muted: true, keyframes: [] })
const full = (over: Partial<SegmentLocal> = {}) => ({ id: 'shot-1', start_ms: 4000, end_ms: 7000, layout: 'vertical', sort_order: 0, crop_boxes: [box('b0', 0, 'shot-video')], lane: 1, ...over }) as unknown as SegmentLocal
const near = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => {
  for (const k of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(a[k] - b[k]) < 1e-6, `${k}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`)
}

test('9.4: which size a B-roll part is — full (one box, another video), half (a Split, the speaker below), else none', () => {
  assert.equal(sizeOf(full(), MAIN), 'full')
  const half = full({ layout: 'split', crop_boxes: [box('b0', 0, 'shot-video'), box('b1', 1, MAIN, 12000)] } as never)
  assert.equal(sizeOf(half, MAIN), 'half')
  assert.equal(sizeOf(full({ crop_boxes: [box('b0', 0, MAIN)] } as never), MAIN), null, 'the main video itself is no B-roll')
  assert.equal(sizeOf(full({ crop_boxes: [{ ...box('b0', 0, null), image_path: 'u/p.jpg' }] } as never), MAIN), null, 'a photo')
  assert.equal(sizeOf(full({ layout: 'split', crop_boxes: [box('b0', 0, 'shot-video'), box('b1', 1, 'other')] } as never), MAIN), null, 'a split of two other videos')
  assert.equal(sizeOf(full({ layout: 'trio' } as never), MAIN), null)
})

test('9.4: around — the same middle, the shape asked, as large as fits', () => {
  near(around({ x: 0, y: 0, w: 1, h: 1 }, 2), HALF_BAND)
  near(around(HALF_BAND, 1), { x: 0, y: 0, w: 1, h: 1 })
  // (a slice near the edge stays inside the picture)
  const v = around({ x: 0.8, y: 0, w: 0.2, h: 1 }, 0.5)
  assert.ok(v.x >= 0 && v.x + v.w <= 1 + 1e-9 && v.y >= 0 && v.y + v.h <= 1 + 1e-9, JSON.stringify(v))
  assert.ok(Math.abs(v.w / v.h - 0.5) < 1e-6)
})

test('9.4: to half — as the worker lays one: the shot\'s middle band on top, the speaker below from the same moment, muted', () => {
  const r = toHalf(full(), { shotAR: 9 / 16, kfs: [{ t_ms: 4000, x: 0, y: 0, w: 1, h: 1 }], speaker: [{ t_ms: 4000, x: 0.3, y: 0, w: 0.4, h: 1 }, { t_ms: 5500, x: 0.35, y: 0, w: 0.4, h: 1 }], speakerAt: 64000, mainVideoId: MAIN, boxId: 'new-box' })
  assert.equal(r.seg.layout, 'split')
  assert.equal(r.seg.crop_boxes.length, 2)
  const [b0, b1] = r.seg.crop_boxes
  assert.equal(b0.source_video_id, 'shot-video')
  assert.equal(b1.id, 'new-box')
  assert.equal(b1.slot_index, 1)
  assert.equal(b1.source_video_id, MAIN)
  assert.equal(b1.source_offset_ms, 64000)
  assert.equal(b1.muted, true)
  // (an MMC 9:16 shot: its band is the worker's HALF_BAND)
  near(r.keyframes.b0[0], HALF_BAND)
  assert.equal(r.keyframes.b0[0].t_ms, 4000)
  // (the speaker's view, as the worker's halfView: as wide, half as tall, the head kept — and it follows them)
  assert.deepEqual(r.keyframes['new-box'].map(k => k.t_ms), [4000, 5500])
  near(r.keyframes['new-box'][0], halfView({ x: 0.3, y: 0, w: 0.4, h: 1 }))
  near(halfView({ x: 0.3, y: 0, w: 0.4, h: 1 }), { x: 0.3, y: 0.08, w: 0.4, h: 0.5 })
  // (its place, lane and times are kept)
  assert.equal(r.seg.id, 'shot-1'); assert.equal(r.seg.start_ms, 4000); assert.equal(r.seg.end_ms, 7000); assert.equal((r.seg as { lane?: number }).lane, 1)
})

test('9.4: to full — the speaker\'s box goes, the shot fills the screen again; a half cut to 9:8 goes back to its 9:16 video', () => {
  const half = full({ layout: 'split', crop_boxes: [box('b0', 0, 'shot-video', 0), box('b1', 1, MAIN, 64000)] } as never)
  const r = toFull(half, { shotAR: 9 / 16, kfs: [{ t_ms: 4000, ...HALF_BAND }] })
  assert.equal(r.seg.layout, 'vertical')
  assert.deepEqual(r.seg.crop_boxes.map(b => b.id), ['b0'])
  near(r.keyframes.b0[0], { x: 0, y: 0, w: 1, h: 1 })
  assert.deepEqual(r.gone, ['b1'])
  const cut = toFull(half, { shotAR: 9 / 8, kfs: [{ t_ms: 4000, x: 0, y: 0, w: 1, h: 1 }], fullVideo: 'full-9x16' })
  assert.equal(cut.seg.crop_boxes[0].source_video_id, 'full-9x16')
  near(cut.keyframes.b0[0], { x: 0, y: 0, w: 1, h: 1 })
})

test('9.4: full → half → full gives the same picture back (an MMC 9:16 shot)', () => {
  const kfs = [{ t_ms: 4000, x: 0, y: 0, w: 1, h: 1 }]
  const h = toHalf(full(), { shotAR: 9 / 16, kfs, speaker: [{ t_ms: 4000, x: 0.3, y: 0, w: 0.4, h: 1 }], speakerAt: 64000, mainVideoId: MAIN, boxId: 'nb' })
  const f = toFull(h.seg, { shotAR: 9 / 16, kfs: h.keyframes.b0 })
  assert.equal(sizeOf(f.seg, MAIN), 'full')
  near(f.keyframes.b0[0], kfs[0])
})

test('9.4: the store puts a resized B-roll in as one step — Undo gives the full shot back, its views too', async () => {
  const g = globalThis as unknown as { window?: unknown; crypto: Crypto }
  g.window ??= { addEventListener() {}, removeEventListener() {} }
  const { useEditorStore } = await import('./store')
  const h = await import('./history')
  const shot = { ...full(), crop_boxes: [{ ...box('b0', 0, 'shot-video'), keyframes: [{ t_ms: 4000, x: 0, y: 0, w: 1, h: 1 }] }] } as unknown as SegmentLocal
  useEditorStore.setState({ segments: [shot], keyframes: { b0: [{ id: 'k0', box_id: 'b0', t_ms: 4000, x: 0, y: 0, w: 1, h: 1 }] } } as never)
  const stop = h.startHistory()
  const r = toHalf(shot, { shotAR: 9 / 16, kfs: [{ t_ms: 4000, x: 0, y: 0, w: 1, h: 1 }], speaker: [{ t_ms: 4000, x: 0.3, y: 0, w: 0.4, h: 1 }], speakerAt: 64000, mainVideoId: MAIN, boxId: 'nb' })
  useEditorStore.getState().replaceBroll('shot-1', r.seg, r.gone)
  let s = useEditorStore.getState()
  assert.equal(s.segments[0].layout, 'split')
  near(s.keyframes.b0[0], HALF_BAND)
  assert.equal(s.keyframes.nb.length, 1)
  await new Promise(res => setTimeout(res, 700))
  h.undo()
  s = useEditorStore.getState()
  assert.equal(s.segments[0].layout, 'vertical')
  assert.equal(s.segments[0].crop_boxes.length, 1)
  near(s.keyframes.b0[0], { x: 0, y: 0, w: 1, h: 1 })
  // (and back to full: the speaker's box and its views go)
  const f = toFull(r.seg, { shotAR: 9 / 16, kfs: r.keyframes.b0 })
  useEditorStore.getState().replaceBroll('shot-1', r.seg, r.gone)
  useEditorStore.getState().replaceBroll('shot-1', f.seg, f.gone)
  assert.ok(!('nb' in useEditorStore.getState().keyframes))
  // (a part that is not there: nothing changes)
  const before = useEditorStore.getState().segments
  useEditorStore.getState().replaceBroll('nope', f.seg, [])
  assert.equal(useEditorStore.getState().segments, before)
  stop()
})
