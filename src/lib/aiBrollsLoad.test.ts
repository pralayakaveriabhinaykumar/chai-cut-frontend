// A clip Make my clips saved with full-screen B-roll (2026-12-14: the worker's saveClip) opens in the
// editor as it would have been laid by hand: the speaker's section whole again, the stock video a layer
// on the B-roll lane over it, the photo a full-frame photo, and the AI B-rolls' note kept.
// Run: npx tsx --test src/lib/aiBrollsLoad.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Overlay } from '@chai-cut/shared'
import { stateFromRows, type SegmentRow } from '@/modules/editor/loadRows'
import { isShot } from '@/modules/editor/shots'
import { cleanAiBrolls } from './aiBrolls'

const VIDEO = 'main-video'
const box = (id: string, seg: string, start: number, src: string | null, kfs: Array<[number, number, number, number, number]>) => ({
  id, segment_id: seg, slot_index: 0, source_video_id: src, source_offset_ms: start, image_path: null, image_motion: null, volume: null, muted: !!src, hidden: null,
  box_keyframes: kfs.map(([t, x, y, w, h]) => ({ id: `${id}-${t}`, box_id: id, t_ms: t, x, y, w, h })),
})
// As the worker saves it: speaker 0–3 s, the stock video 3–6 s (its own part, the speaker's cut around it), speaker 6–10 s
const rows = (): SegmentRow[] => JSON.parse(JSON.stringify([
  { id: 'a', clip_id: 'c', start_ms: 0, end_ms: 3000, layout: 'vertical', sort_order: 0, video_offset_ms: null, frame: null, crop_boxes: [box('a0', 'a', 0, null, [[0, 0.3, 0, 0.316, 1]])] },
  { id: 'shot', clip_id: 'c', start_ms: 3000, end_ms: 6000, layout: 'vertical', sort_order: 1, video_offset_ms: null, frame: null, crop_boxes: [box('s0', 'shot', 0, 'stock-video', [[3000, 0, 0, 1, 1]])] },
  { id: 'b', clip_id: 'c', start_ms: 6000, end_ms: 10000, layout: 'vertical', sort_order: 2, video_offset_ms: null, frame: null, crop_boxes: [box('b0', 'b', 6000, null, [[6000, 0.35, 0, 0.316, 1], [8000, 0.4, 0, 0.316, 1]])] },
]))
const overlays = [{ id: 'photo', clip_id: 'c', type: 'image', storage_path: 'overlays/u/wikimedia-1--Wikimedia-Charminar-reel.jpg', source_video_id: null, source_offset_ms: 0, x: 0, y: 0, w: 1, h: 1, start_ms: 12000, end_ms: 14000, z_index: 0, created_at: '' }] as unknown as Overlay[]
const alts = [{ ref: 'pixabay:7', provider: 'pixabay', title: 'rain', thumb: 'https://cdn.pixabay.com/t.jpg', preview: '', url: 'https://cdn.pixabay.com/v.mp4', width: 1280, height: 720, duration: 9 }]
const layers = { broll: ['shot'], aiBrolls: { shot: { kind: 'video', start_ms: 3000, end_ms: 6000, said: 'it rained', queries: ['rain'], alts, at: 0 } } }

test('the stock video comes back as a layer on the B-roll lane, the speaker\'s section whole under it', () => {
  const { loaded } = stateFromRows({ rows: rows(), layers, mainVideoId: VIDEO, startMs: 60000, endMs: 75000, trimRanges: null, overlays, textOverlays: [], audioTracks: [], transitions: [] })
  const shots = loaded.segments.filter(s => isShot(s, VIDEO))
  assert.deepEqual(shots.map(s => [s.id, s.start_ms, s.end_ms, s.lane, s.crop_boxes[0].source_video_id]), [['shot', 3000, 6000, 'broll', 'stock-video']])
  const sections = loaded.segments.filter(s => !isShot(s, VIDEO)).map(s => [s.start_ms, s.end_ms, s.layout])
  assert.deepEqual(sections[0], [0, 10000, 'vertical'], 'the speaker part grew back over the B-roll and joined the part after it')
  // The full-frame photo is a photo like any other
  assert.deepEqual(loaded.overlays.map(o => [o.id, o.x, o.y, o.w, o.h, o.start_ms, o.end_ms]), [['photo', 0, 0, 1, 1, 12000, 14000]])
  // And the note keeps what was picked and why
  assert.equal(cleanAiBrolls(layers.aiBrolls).shot.said, 'it rained')
})
