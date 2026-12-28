import { test } from 'node:test'
import assert from 'node:assert/strict'
import { joinClip, type JoinInput } from './apply'
import { cleanTemplate, type ReelTemplate } from './template'
import type { Busy, Moment, Piece, SourceVideo } from './types'

const video = (o: Partial<SourceVideo> = {}): SourceVideo => ({ id: 'v1', duration_ms: 60_000, width: 1920, height: 1080, words: [], cuts: [], faces: [], good: [], ...o })
const slot = (a: number, b: number, o: object = {}) => ({ start_ms: a, end_ms: b, layout: 'full', crop: [], speed: 1, transition_in: { type: 'cut', ms: 0 }, score: 0.9, ...o })
const template = (slots: object[], o: object = {}): ReelTemplate => cleanTemplate({ v: 1, duration_ms: 3000, aspect: '9:16', fps: 30, kind: 'montage', slots, texts: [],
  captions: { on: false, styles: [], position: 'bottom', score: 0.9 }, music: { tempo: 0, beats: [], downbeats: [], score: 0 }, look: { brightness: 0, contrast: 0, saturation: 0, score: 0.3 }, ...o })!
const piecesOf = (t: ReelTemplate): Piece[] => t.slots.map((s, i) => ({ slot: i, start_frame: Math.round(s.start_ms * 0.03), end_frame: Math.round(s.end_ms * 0.03), start_ms: s.start_ms, end_ms: s.end_ms, speed: s.speed, transition_in: s.transition_in }))
const ids = () => { let n = 0; return () => `id${++n}` }
const join = (t: ReelTemplate, o: Partial<JoinInput> = {}) => {
  const pieces = o.pieces ?? piecesOf(t)
  return joinClip({ template: t, pieces, moments: pieces.map((_, i): Moment => ({ video_id: 'v1', source_ms: i * 5000 })), videos: [video()], texts: [], newId: ids(), ...o })!
}
const THREE = [slot(0, 1000), slot(1000, 2000, { transition_in: { type: 'zoomin', ms: 300 } }), slot(2000, 3000)]
const keys = (c: ReturnType<typeof join>, i: number, b = 0) => c.save.segments[i].crop_boxes[b].keyframes

test('each piece becomes one part that starts where the last one ends and plays its own moment', () => {
  const c = join(template(THREE))
  assert.deepEqual(c.save.segments.map(s => [s.start_ms, s.end_ms, s.sort_order, s.crop_boxes[0].source_offset_ms]), [[0, 1000, 0, 0], [1000, 2000, 1, 5000], [2000, 3000, 2, 10000]])
})
test('the same input gives the same clip', () => assert.deepEqual(join(template(THREE)), join(template(THREE))))
test('a transition sits after the part before it', () => {
  const c = join(template(THREE))
  assert.deepEqual(c.save.transitions.map(t => [t.after_segment_id, t.type, t.duration_ms]), [[c.save.segments[0].id, 'zoomin', 300]])
})
test('a transition is never longer than the shorter part beside it', () => {
  const c = join(template([slot(0, 200), slot(200, 3000, { transition_in: { type: 'fade', ms: 900 } })]))
  assert.equal(c.save.transitions[0].duration_ms, 200)
})
test('fewer moments than pieces: the last pieces are left out, with their transitions', () => {
  const c = join(template(THREE), { moments: [{ video_id: 'v1', source_ms: 0 }] })
  assert.equal(c.save.segments.length, 1)
  assert.equal(c.save.transitions.length, 0)
  assert.ok(c.notes.every(n => n.at_ms < 1000))
})
test('no moment at all: no clip', () => assert.equal(joinClip({ template: template(THREE), pieces: piecesOf(template(THREE)), moments: [], videos: [video()], texts: [], newId: ids() }), null))

test('a wide video fills the tall frame, on the middle, when no face is known', () => {
  const [k] = keys(join(template(THREE)), 0)
  assert.ok(Math.abs(k.w - 0.3164) < 1e-3 && k.h === 1 && Math.abs(k.x + k.w / 2 - 0.5) < 1e-6)
})
test('the view goes to the face, and stays inside the picture', () => {
  const at = (x: number) => keys(join(template(THREE), { videos: [video({ faces: [{ t_ms: 400, x, y: 0.2, w: 0.1, h: 0.2 }] })] }), 0)[0]
  assert.ok(Math.abs(at(0.6).x + at(0.6).w / 2 - 0.65) < 1e-6)
  assert.ok(at(0.9).x + at(0.9).w <= 1 + 1e-9)
})
test('a face seen only at another moment does not move the view', () => {
  const [k] = keys(join(template(THREE), { videos: [video({ faces: [{ t_ms: 30_000, x: 0.8, y: 0.2, w: 0.1, h: 0.2 }] })] }), 0)
  assert.ok(Math.abs(k.x + k.w / 2 - 0.5) < 1e-6)
})
test('a zoom of the reel is on the piece at clip times, with the face still in view', () => {
  const zoom = [{ t: 0, x: 0, y: 0, w: 1, h: 1 }, { t: 1, x: 0.25, y: 0.5, w: 0.5, h: 0.5 }]
  const c = join(template([slot(0, 1000), slot(1000, 3000, { crop: zoom })]), { videos: [video({ faces: [{ t_ms: 6000, x: 0.45, y: 0.1, w: 0.1, h: 0.2 }] })] })
  const [a, b] = keys(c, 1)
  assert.deepEqual([a.t_ms, b.t_ms], [1000, 3000])
  assert.ok(Math.abs(b.w / a.w - 0.5) < 1e-6)
  assert.ok(b.y <= 0.1 && b.y + b.h >= 0.3 && b.x <= 0.45 && b.x + b.w >= 0.55)
})
test('black bars of the user\'s video stay out of view', () => {
  const box = { x: 0, y: 0.125, w: 1, h: 0.75 }
  const [k] = keys(join(template(THREE), { videos: [video({ picture_box: box })] }), 0)
  assert.ok(k.y >= box.y - 1e-9 && k.y + k.h <= box.y + box.h + 1e-9)
})
test('split and three get their boxes; a framed slot shows the whole picture', () => {
  const c = join(template([slot(0, 1000, { layout: 'split' }), slot(1000, 2000, { layout: 'three' }), slot(2000, 3000, { layout: 'framed' })]))
  assert.deepEqual(c.save.segments.map(s => [s.layout, s.crop_boxes.length]), [['split', 2], ['trio', 3], ['horizontal', 1]])
  const [k] = keys(c, 2)
  assert.deepEqual([k.x, k.y, k.w, k.h], [0, 0, 1, 1])
})
test('a second video is named on its part, the clip\'s own is not', () => {
  const c = join(template(THREE), { videos: [video(), video({ id: 'v2', width: 1080, height: 1920 })], moments: [{ video_id: 'v1', source_ms: 0 }, { video_id: 'v2', source_ms: 700 }, { video_id: 'v1', source_ms: 9000 }] })
  assert.deepEqual(c.save.segments.map(s => s.crop_boxes[0].source_video_id), [null, 'v2', null])
  assert.equal(keys(c, 1)[0].w, 1)
})

test('a music reel plays without the video\'s own sound, a talking one with it, and the caller may choose', () => {
  assert.equal(join(template(THREE)).save.originalSound.muted, true)
  assert.equal(join(template(THREE, { kind: 'talking' })).save.originalSound.muted, false)
  assert.equal(join(template(THREE), { ownSound: true }).save.originalSound.muted, false)
})
test('music picked by the user starts with the clip and stops with it', () => {
  const c = join(template(THREE), { music: { storage_path: 'm.mp3', offset_ms: 1200 } })
  assert.deepEqual(c.save.audioTracks.map(a => [a.storage_path, a.start_ms, a.end_ms, a.offset_ms]), [['m.mp3', 0, 3000, 1200]])
  assert.equal(join(template(THREE)).save.audioTracks.length, 0)
})
test('captions: the best style, never a font of its own, at the reel\'s place; off when the reel has none', () => {
  const s = join(template(THREE, { captions: { on: true, styles: ['tpl:beast', 'tpl:clean'], position: 'top', score: 0.9 } })).save.captionStyle
  assert.equal(s.enabled, true); assert.equal(s.template, 'tpl:beast'); assert.equal(s.font, null)
  assert.ok(s.position_y! > 0.1 && s.position_y! < 0.35)
  assert.equal(join(template(THREE)).save.captionStyle.enabled, false)
})
test('the look is on the editor\'s own scale, 100 = untouched', () => {
  assert.deepEqual(join(template(THREE)).save.filters, { brightness: 100, contrast: 100, saturation: 100 })
  assert.deepEqual(join(template(THREE, { look: { brightness: -0.247, contrast: 0.1, saturation: -1, score: 0.3 } })).save.filters, { brightness: 75, contrast: 110, saturation: 0 })
})
test('no brand kit goes on by itself', () => assert.equal(join(template(THREE)).save.brand, null))
test('notes only for what the reading was unsure of, in clip order', () => {
  const c = join(template([slot(0, 1000), slot(1000, 2000, { score: 0.3, transition_in: { type: 'fade', ms: 200 } }), slot(2000, 3000, { score: 0.2, layout: 'split' })],
    { look: { brightness: 0.2, contrast: 0, saturation: 0, score: 0.3 } }))
  assert.deepEqual(c.notes.map(n => [n.kind, n.at_ms]), [['look', 0], ['transition', 1000], ['layout', 2000]])
  assert.deepEqual(join(template(THREE)).notes, [])
})

const TALK = { kind: 'talking' }
test('talking: every cut changes the view, on the same layout too, and the face stays in view', () => {
  const face = { t_ms: 0, x: 0.45, y: 0.15, w: 0.1, h: 0.2 }
  const c = join(template(THREE, TALK), { moments: [0, 1000, 2000].map(source_ms => ({ video_id: 'v1', source_ms })), videos: [video({ faces: [0, 1000, 2000, 3000].map(t_ms => ({ ...face, t_ms })) })] })
  const w = c.save.segments.map((_, i) => keys(c, i)[0].w)
  assert.ok(w[1] < w[0] * 0.85 && Math.abs(w[2] - w[0]) < 1e-9)
  for (const i of [0, 1, 2]) for (const k of keys(c, i)) assert.ok(k.x <= face.x + 1e-9 && k.x + k.w >= face.x + face.w - 1e-9 && k.y <= face.y + 1e-9 && k.y + k.h >= face.y + face.h - 1e-9)
})
test('talking: a cut that already changes the layout needs no zoom of ours', () => {
  const c = join(template([slot(0, 1000), slot(1000, 2000, { layout: 'framed' }), slot(2000, 3000)], TALK))
  assert.equal(keys(c, 1)[0].w, 1)
  assert.equal(keys(c, 2)[0].w, keys(c, 0)[0].w)
})
test('talking: a zoom of the reel goes on from where our view is', () => {
  const zoom = [{ t: 0, x: 0, y: 0, w: 1, h: 1 }, { t: 1, x: 0.1, y: 0.1, w: 0.8, h: 0.8 }]
  const [a, b] = keys(join(template([slot(0, 1000), slot(1000, 3000, { crop: zoom })], TALK)), 1)
  assert.ok(Math.abs(b.w / a.w - 0.8) < 1e-6)
})
test('talking plays at normal speed with plain cuts: a transition would stop the lips', () => {
  const c = join(template(THREE.map(s => ({ ...s, speed: 1.5 })), TALK))
  assert.ok(c.save.segments.every(s => s.speed === 1))
  assert.deepEqual(c.save.transitions, [])
})
test('a music reel gets no zooms of ours', () => {
  const c = join(template(THREE))
  assert.equal(new Set(c.save.segments.map((_, i) => keys(c, i)[0].w)).size, 1)
})

const CAPS = { captions: { on: true, styles: ['tpl:clean'], position: 'middle', score: 0.9 } }
const talker = (y: number, h: number) => video({ faces: Array.from({ length: 200 }, (_, i) => ({ t_ms: i * 100, x: 0.45, y, w: 0.1, h })) })
test('captions that would lie on the face go under it, and stay above the app\'s buttons', () => {
  const y = (v: SourceVideo) => join(template(THREE, CAPS), { videos: [v] }).save.captionStyle.position_y!
  assert.equal(y(talker(0.1, 0.2)), 0.5)
  assert.ok(y(talker(0.3, 0.25)) > 0.58 && y(talker(0.3, 0.25)) <= 0.78)
  assert.ok(y(talker(0.5, 0.45)) <= 0.78)
})
test('whoever places the texts is told where the face and the captions are on the clip', () => {
  let got: Busy[] = []
  join(template([slot(0, 1000), slot(1000, 3000, { layout: 'framed' })], CAPS), { videos: [talker(0.2, 0.2)], texts: (busy: readonly Busy[]) => { got = [...busy]; return [] } })
  const faces = got.filter(b => b.what === 'face'), caps = got.filter(b => b.what === 'captions')
  assert.deepEqual(faces.map(f => [f.start_ms, f.end_ms]), [[0, 1000], [1000, 3000]])
  const [a, b] = faces.map(f => f.box)
  assert.ok(Math.abs(a[0] + a[2] / 2 - 0.5) < 1e-6 && Math.abs(a[1] - 0.2) < 1e-6 && Math.abs(a[2] - 0.1 / 0.3164) < 1e-3)   // the tall view
  assert.ok(Math.abs(b[0] - 0.45) < 1e-6 && b[1] > 0.34 && b[1] + b[3] < 0.66)                                              // the whole wide picture, in the middle
  assert.deepEqual([caps.length, caps[0].start_ms, caps[0].end_ms], [1, 0, 3000])
  assert.ok(caps[0].box[1] < 0.5 && caps[0].box[1] + caps[0].box[3] > 0.5)
})
test('talking: a cut from our closer view into a zoom of the reel still shows (r10, 14.1 s)', () => {
  const into = [{ t: 0, x: 0.115, y: 0.115, w: 0.77, h: 0.77 }, { t: 1, x: 0, y: 0, w: 1, h: 1 }]
  const c = join(template([slot(0, 1000), slot(1000, 2000), slot(2000, 3000, { crop: into })], TALK))
  const before = keys(c, 1).at(-1)!.w, after = keys(c, 2)[0].w
  assert.ok(Math.abs(Math.log(after / before)) > 0.12, `${before} -> ${after}`)
})
test('a text\'s font is written as the editor names it', () => {
  const text = { id: 't', text: 'Your text', start_ms: 0, end_ms: 900, x: 0.1, y: 0.2, size: 60, color: '#FFFFFF', font: 'Oswald-Bold' }
  assert.equal(join(template(THREE), { texts: [text] }).save.textOverlays[0].font, 'Oswald')
})
