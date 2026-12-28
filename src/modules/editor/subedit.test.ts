// Sub-edit's plan laid in the editor (subedit.ts): the server's plan replaces the main video's own framing and nothing else.
// Run: npx tsx --test src/modules/editor/subedit.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SegmentLocal } from '@chai-cut/shared'
import type { Cast, SubEditOptions } from '@/server/subedit/types'
import { DEFAULT_OPTIONS, cantPlan, framingKey, planInto, replaceable, shotIn, withDefaults, type SubEditMark } from './subedit'
import { subEdit } from '@/server/subedit'
import { planClip, toParts } from '@/server/services/subeditPlan'
import type { KeyframeMap } from './store'

const MAIN = 'main-video'
// Raj's recorded test reading (0–40 s of a two-person conversation, 5 people found)
const cast = JSON.parse(readFileSync(join(process.cwd(), 'src/server/subedit/__tests__/scene-cast.json'), 'utf8')) as Cast
const LEN = 40000

const section = (id: string, a: number, b: number, over: Partial<SegmentLocal> = {}): SegmentLocal => ({
  id, start_ms: a, end_ms: b, layout: 'vertical', sort_order: 0,
  crop_boxes: [{ id: `${id}-b`, slot_index: 0, source_video_id: null, source_offset_ms: a, keyframes: [{ t_ms: a, x: 0.3, y: 0, w: 0.32, h: 1 }] }],
  ...over,
} as SegmentLocal)
const broll = (id: string, a: number, b: number): SegmentLocal => ({
  id, start_ms: a, end_ms: b, layout: 'vertical', sort_order: 0,
  crop_boxes: [{ id: `${id}-b`, slot_index: 0, source_video_id: 'stock-video', source_offset_ms: 0, keyframes: [{ t_ms: a, x: 0, y: 0, w: 1, h: 1 }] }],
} as SegmentLocal)
const kfsOf = (segs: SegmentLocal[]): KeyframeMap => Object.fromEntries(segs.flatMap(s => s.crop_boxes.map(b => [b.id, b.keyframes.map(k => ({ id: `${b.id}-${k.t_ms}`, box_id: b.id, ...k }))])))
// (the server's plan, as the route makes it: server/services/subeditPlan.ts planClip)
const serverPlan = (options: SubEditOptions = withDefaults({}), range: [number, number] = [0, LEN]) => planClip(cast, options, range)
const plan = (segments: SegmentLocal[], extra: Partial<Parameters<typeof planInto>[0]> & { options?: SubEditOptions } = {}) => {
  const { options, ...rest } = extra
  return planInto({ segments, keyframes: kfsOf(segments), trims: [], range: [0, LEN], mainVideoId: MAIN, plan: serverPlan(options), ...rest })
}
const mainRow = (segs: SegmentLocal[]) => segs.filter(s => !s.crop_boxes.some(b => b.source_video_id === 'stock-video')).sort((a, b) => a.start_ms - b.start_ms)

test('the plan covers the clip end to end, each part with its views and what it is to Sub-edit', () => {
  const out = plan([section('a', 0, LEN)])
  const row = mainRow(out.segments)
  assert.ok(out.laid > 3, `a conversation is more than one shot (${out.laid})`)
  assert.equal(row[0].start_ms, 0)
  assert.equal(row[row.length - 1].end_ms, LEN)
  for (let i = 1; i < row.length; i++) assert.equal(row[i].start_ms, row[i - 1].end_ms, 'no gap or overlap')
  for (const s of row) {
    assert.ok(['vertical', 'split', 'trio', 'frame_blur_fill'].includes(s.layout))
    assert.ok((s.subedit as SubEditMark).srcStartMs >= 0)
    for (const b of s.crop_boxes) assert.ok(out.keyframes[b.id]?.length, 'every box has its views')
  }
  assert.deepEqual(out.gone, ['a'])
})

test('the same parts as the worker lays (toParts of the planner, as backend subedit_clip.ts toClip)', () => {
  const direct = toParts(subEdit(cast, DEFAULT_OPTIONS, 9 / 16).sections, cast, 0, LEN)
  const row = mainRow(plan([section('a', 0, LEN)]).segments)
  assert.deepEqual(row.map(s => [s.start_ms, s.end_ms, s.layout]), direct.map(p => [p.start_ms, p.end_ms, p.layout]))
})

test('a part the person locked, and a frame with media in it, stay as they are: the plan is cut around them', () => {
  const locked = section('lock', 10000, 15000, { locked: true })
  const screen = section('screen', 20000, 25000, { layout: 'frame_face_cam' as SegmentLocal['layout'] })
  const out = plan([section('a', 0, 10000), locked, section('b', 15000, 20000), screen, section('c', 25000, LEN)])
  const row = mainRow(out.segments)
  assert.ok(row.find(s => s.id === 'lock' && s.start_ms === 10000 && s.end_ms === 15000))
  assert.ok(row.find(s => s.id === 'screen'))
  for (const s of row) if (s.id !== 'lock' && s.id !== 'screen') {
    assert.ok(s.end_ms <= 10000 || s.start_ms >= 15000, 'nothing laid over the locked part')
    assert.ok(s.end_ms <= 20000 || s.start_ms >= 25000, 'nothing laid over the frame')
  }
  for (let i = 1; i < row.length; i++) assert.equal(row[i].start_ms, row[i - 1].end_ms, 'still end to end')
  assert.deepEqual([...out.gone].sort(), ['a', 'b', 'c'])
})

test('B-roll on top stays on top, the plan under it', () => {
  const out = plan([section('a', 0, LEN), broll('v', 5000, 8000)])
  assert.ok(out.segments.find(s => s.id === 'v' && s.start_ms === 5000 && s.end_ms === 8000))
  assert.equal(mainRow(out.segments)[0].start_ms, 0)
  assert.ok(mainRow(out.segments).some(s => s.start_ms <= 5000 && s.end_ms > 5000), 'the main video is framed under the B-roll too')
})

test('with part of the clip removed, the plan lands on the timeline as it plays', () => {
  // 10–20 s of the video removed: the clip plays 30 s
  const trims: [number, number][] = [[10000, 20000]]
  const out = plan([section('a', 0, 30000)], { trims })
  const row = mainRow(out.segments)
  assert.equal(row[0].start_ms, 0)
  assert.equal(row[row.length - 1].end_ms, 30000)
  for (let i = 1; i < row.length; i++) assert.equal(row[i].start_ms, row[i - 1].end_ms)
})

test('planning again with the same choices gives the same framing (so it is not taken for changes by hand)', () => {
  const first = plan([section('a', 0, LEN)])
  const again = planInto({ segments: first.segments, keyframes: first.keyframes, trims: [], range: [0, LEN], mainVideoId: MAIN, plan: serverPlan() })
  assert.equal(framingKey(again.segments, again.keyframes, MAIN), framingKey(first.segments, first.keyframes, MAIN))
  // A view moved by hand is a change
  const moved = { ...first.keyframes }
  const box = mainRow(first.segments)[0].crop_boxes[0].id
  moved[box] = moved[box].map(k => ({ ...k, x: Math.min(1, k.x + 0.1) }))
  assert.notEqual(framingKey(first.segments, moved, MAIN), framingKey(first.segments, first.keyframes, MAIN))
})

test('a choice plans differently: only one person shown gives one person everywhere', () => {
  const only = cast.people.find(p => p.alive)!.id
  const out = plan([section('a', 0, LEN)], { options: withDefaults({ only }) })
  for (const s of mainRow(out.segments)) assert.equal(s.layout === 'split' || s.layout === 'trio', false, `${s.layout} at ${s.start_ms}`)
})

test('what Sub-edit may replace, and when it can’t plan here', () => {
  assert.equal(replaceable(section('a', 0, 1000), MAIN), true)
  assert.equal(replaceable(section('a', 0, 1000, { locked: true }), MAIN), false)
  assert.equal(replaceable(section('a', 0, 1000, { hidden: true }), MAIN), false)
  assert.equal(replaceable(broll('v', 0, 1000), MAIN), false)
  assert.equal(cantPlan([section('a', 0, LEN)], cast, [0, LEN]), null)
  assert.match(cantPlan([section('a', 0, LEN)], cast, [0, 45000]) ?? '', /moved since it was read/)
  assert.match(cantPlan([section('a', 0, LEN, { video_offset_ms: 2000 })], cast, [0, LEN]) ?? '', /put in between/)
})

test('the shot under the playhead, from the plan’s shots (as the planner finds it)', () => {
  const { shots } = serverPlan()
  assert.ok(shots.length > 1)
  assert.equal(shotIn(shots, -5000), shots[0], 'before the first shot: the first')
  assert.equal(shotIn(shots, shots[1].startMs), shots[1])
  assert.equal(shotIn(shots, shots[1].startMs - 1), shots[0])
  assert.equal(shotIn(shots, 10 ** 9), shots[shots.length - 1], 'after the end: the last')
  assert.equal(shotIn([], 1000), null)
})
