// Copy of mobileR src/editor/subedit/__tests__/whole.test.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
// Film style's whole picture (whole.ts): a title wider than a crop is shown whole, once per shot, never in Podcast
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { subEdit } from '../index'
import { wordy } from '../whole'
import { DEFAULT_OPTIONS, type Cast, type CastFrame, type SubEditOptions } from '../types'

const opts = (o: Partial<SubEditOptions> = {}): SubEditOptions => ({ ...DEFAULT_OPTIONS, ...o })
const at = (r: ReturnType<typeof subEdit>, sec: number) => r.sections.find((s) => s.startMs <= sec * 1000 && s.endMs > sec * 1000)!

/** n frames at 12 fps with nobody in them; text read every 6th frame (2 a second), lines from text(i) */
function textCast(n: number, text: (i: number) => number[][], cuts: number[] = []): Cast {
  const frames: CastFrame[] = Array.from({ length: n }, (_, i) => ({ t: Math.round((i * 1000) / 12), s: [], ...(i % 6 === 0 ? { tx: text(i) } : {}) }))
  return { version: 1, fps: 12, width: 1920, height: 1080, startMs: 0, endMs: Math.round((n * 1000) / 12), cuts, voice: frames.map(() => 0), people: [], frames, timings: {} }
}
const TITLE = [0.25, 0.45, 0.5, 0.08] // one line, half the picture wide: no 9:16 crop (0.32 wide) holds it

test('a title card wider than a crop is the whole picture, the next shot is a crop again', () => {
  const c = textCast(240, (i) => (i < 24 ? [TITLE] : []), [2000, 4000])
  const r = subEdit(c, opts({ style: 'film' }), 9 / 16)
  assert.equal(at(r, 1).layout, 'wide')
  assert.equal(at(r, 1).whole, 'title')
  assert.equal(at(r, 3).layout, 'vertical')
  assert.equal(at(r, 3).whole, undefined)
})

test('Podcast style never shows a title card whole', () => {
  const c = textCast(240, (i) => (i < 24 ? [TITLE] : []), [2000, 4000])
  const r = subEdit(c, opts({ style: 'podcast' }), 9 / 16)
  assert.ok(r.sections.every((s) => !s.whole))
})

test('text that stays put all clip long (a watermark) and fine print seen once are not titles', () => {
  const mark = textCast(96, () => [[0.05, 0.05, 0.4, 0.05]], [2000, 4000, 6000])
  assert.ok(subEdit(mark, opts({ style: 'film' }), 9 / 16).sections.every((s) => !s.whole))
  const fine = textCast(24, (i) => (i === 6 ? [[0.3, 0.9, 0.4, 0.025]] : []))
  assert.ok(subEdit(fine, opts({ style: 'film' }), 9 / 16).sections.every((s) => !s.whole))
})

test('two words far apart on one row (two corner logos) are not one wide line', () => {
  const c = textCast(240, (i) => (i < 24 ? [[0.03, 0.1, 0.1, 0.03], [0.84, 0.1, 0.1, 0.03]] : []), [2000, 4000])
  assert.ok(subEdit(c, opts({ style: 'film' }), 9 / 16).sections.every((s) => !s.whole))
})

test('a shot shorter than the minimum keeps its crop', () => {
  const c = textCast(240, (i) => (i < 6 ? [TITLE] : []), [500, 4000])
  assert.notEqual(at(subEdit(c, opts({ style: 'film' }), 9 / 16), 0.2).whole, 'title')
})

/** A talking head (a face 0.18 of the frame high) with wide burned-in subtitles under it all through */
function headCast(n: number, cuts: number[] = []): Cast {
  const c = textCast(n, (i) => [[0.2, 0.85, 0.6, 0.06]], cuts)
  c.frames.forEach((f) => { f.s = [{ p: 1, x: 0.45, y: 0.2, w: 0.1, h: 0.18, m: 0.1, k: 'f' as const }] })
  c.people = [{ id: 1, seenMs: 1000, alive: true, bestMs: 0, bestBox: [0.45, 0.2, 0.1, 0.18] }]
  return c
}

test('Film style: a talking head with subtitles under them keeps the crop (the text is theirs, not a title)', () => {
  for (const style of ['film', 'auto'] as const) assert.ok(subEdit(headCast(240, [4000, 8000, 12000]), opts({ style }), 9 / 16).sections.every((s) => !s.whole))
})

test('captions burned in all through a vlog (changing, in the bottom band) are never a title, with or without a person', () => {
  const c = textCast(480, (i) => [[0.15 + (i % 12) * 0.005, 0.86, 0.6, 0.05]], [5000, 10000, 15000, 20000, 25000, 30000, 35000])
  c.frames.forEach((f, i) => { if (f.tx) f.ts = [`words number ${i}`] })
  assert.ok(subEdit(c, opts({ style: 'film' }), 9 / 16).sections.every((s) => !s.whole))
})

test('a texture read as text (railings, tiles, a carved eave) is not a title', () => {
  for (const str of ['l.l.l D,I l.I,l.I,l.fj l.L', '1111 i1111118E,', 'YY.Y*P777?Fff ff *YY*trtrtYY 7', '-+E. YYf y77YYY7*YYYYYYYYYY "7']) assert.equal(wordy(str), false, str)
  for (const str of ['SRINAGEN.DRA TANGALA', 'BVSN DRASAD', 'CO PRODUCERS', 'NAGA C!1.41T_4NYA', '04.12. 2026', 'NO MATCH FOUND']) assert.equal(wordy(str), true, str)
  const c = textCast(240, (i) => (i < 24 ? [TITLE] : []), [2000, 4000])
  c.frames.forEach((f) => { if (f.tx) f.ts = f.tx.map(() => 'tHIIIIIIIFlli s i K*i flllf') })
  assert.ok(subEdit(c, opts({ style: 'film' }), 9 / 16).sections.every((s) => !s.whole))
})

test('a credit card split by a false cut into a shot under the minimum stays whole all through (no flicker)', () => {
  // title 0–2 s, a false cut at 2 s and at 2.5 s, the same title to 4.5 s, then a picture
  const c = textCast(240, (i) => (i < 54 ? [TITLE] : []), [2000, 2500, 4500])
  const r = subEdit(c, opts({ style: 'film' }), 9 / 16)
  for (const t of [1, 2.2, 3.5]) assert.equal(at(r, t).whole, 'title', `at ${t} s`)
  assert.equal(at(r, 6).whole, undefined)
})
