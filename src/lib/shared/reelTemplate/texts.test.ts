import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { placeTexts, SAFE, MIN_TEXT_PX, MAX_TEXT_PX, MAX_TEXTS, CHAR_EM } from './texts'
import { cleanTemplate, PLACEHOLDER, type ReelTemplate, type TemplateText, type Box } from './template'
import type { Busy, Piece } from './types'

const FPS = 30
/** a template with these slots (ms) and texts */
function tpl(slots: [number, number][], texts: Partial<TemplateText>[], aspect = '9:16'): ReelTemplate {
  const t = cleanTemplate({
    v: 1, duration_ms: slots[slots.length - 1][1], aspect, fps: FPS, kind: 'montage',
    slots: slots.map(([start_ms, end_ms]) => ({ start_ms, end_ms, layout: 'full', transition_in: { type: 'cut', ms: 0 }, score: 1 })),
    texts: texts.map(x => ({ start_ms: 0, end_ms: 1000, box: [0.2, 0.4, 0.6, 0.05], size: 0.05, color: '#FFCC00', font: 'Anton-Regular', animation: 'pop', score: 0.9, ...x })),
  })
  assert.ok(t)
  return t
}
/** pieces exactly on the template's slots (or moved: [start, end] in clip ms per slot) */
function piecesOf(t: ReelTemplate, moved?: [number, number][], count = t.slots.length): Piece[] {
  return t.slots.slice(0, count).map((s, i) => {
    const [a, b] = moved?.[i] ?? [s.start_ms, s.end_ms]
    return { slot: i, start_frame: Math.round(a * FPS / 1000), end_frame: Math.round(b * FPS / 1000), start_ms: a, end_ms: b, speed: 1, transition_in: { type: 'cut', ms: 0 } }
  })
}
function ids() { let n = 0; return () => `t${++n}` }
const inSafe = (o: { x: number | null; y: number | null; w?: number | null }) =>
  o.x! >= SAFE.left - 1e-9 && o.x! + (o.w ?? 0) <= SAFE.right + 1e-9 && o.y! >= SAFE.top - 1e-9 && o.y! <= SAFE.bottom + 1e-9
const boxOf = (o: { x: number | null; y: number | null; w?: number | null; size: number | null }) =>
  [o.x!, o.y!, o.w ?? 0, (o.size ?? 0) * 1.15 / 1920] as Box
const hits = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]

test('a title becomes one "Your text" in its place, with the reel\'s font, colour and entrance, at its time', () => {
  const t = tpl([[0, 2000], [2000, 5000]], [{ start_ms: 500, end_ms: 3500, box: [0.2, 0.3, 0.6, 0.05] }])
  const out = placeTexts(t, piecesOf(t), ids())
  assert.equal(out.length, 1)
  const o = out[0]
  assert.equal(o.id, 't1'); assert.equal(o.text, PLACEHOLDER)
  assert.equal(o.start_ms, 500); assert.equal(o.end_ms, 3500)
  assert.equal(o.font, 'Anton-Regular'); assert.equal(o.color, '#FFCC00'); assert.equal(o.animation, 'pop')
  assert.ok(Math.abs(o.x! - 0.2) < 1e-6 && Math.abs(o.y! - 0.3) < 1e-6 && Math.abs(o.w! - 0.6) < 1e-6, JSON.stringify(o))
  assert.ok(o.size! >= MIN_TEXT_PX && o.size! <= MAX_TEXT_PX)
})

test('when a piece moved from its slot (whole frames, the music\'s tempo), its text moves and stretches with it', () => {
  const t = tpl([[0, 2000], [2000, 4000]], [{ start_ms: 2500, end_ms: 3500 }])
  const out = placeTexts(t, piecesOf(t, [[0, 2100], [2100, 5100]]), ids())     // the 2nd slot: 3 s from 2.1 s on
  assert.equal(out.length, 1)
  assert.equal(out[0].start_ms, 2850); assert.equal(out[0].end_ms, 4350)
})

test('a text after the last filled piece is left out; one running past it is cut there; a sliver left over is dropped', () => {
  const t = tpl([[0, 2000], [2000, 4000], [4000, 6000]], [
    { start_ms: 4500, end_ms: 5500, box: [0.1, 0.2, 0.5, 0.05] },
    { start_ms: 1000, end_ms: 5000, box: [0.1, 0.5, 0.5, 0.05] },
    { start_ms: 3900, end_ms: 4500, box: [0.1, 0.7, 0.5, 0.05] },
  ])
  const out = placeTexts(t, piecesOf(t, undefined, 2), ids())
  assert.equal(out.length, 1, JSON.stringify(out))
  assert.equal(out[0].start_ms, 1000); assert.equal(out[0].end_ms, 4000)
})

test('a text at the edge of the reel is moved inside the safe area; one wider than it is narrowed', () => {
  const t = tpl([[0, 3000]], [
    { start_ms: 0, end_ms: 1000, box: [0.9, 0.02, 0.1, 0.04] },               // top right corner
    { start_ms: 1000, end_ms: 2000, box: [0, 0.9, 1, 0.08] },                  // full width, at the bottom
  ])
  const out = placeTexts(t, piecesOf(t), ids())
  assert.equal(out.length, 2)
  for (const o of out) assert.ok(inSafe(o), JSON.stringify(o))
  assert.ok(out[1].w! <= SAFE.right - SAFE.left + 1e-9)
})

test('every text is a readable size: tiny ones grow, huge ones shrink (to one line across the safe area at most)', () => {
  const t = tpl([[0, 3000]], [
    { start_ms: 0, end_ms: 1000, size: 0.01, box: [0.3, 0.3, 0.1, 0.01] },
    { start_ms: 1000, end_ms: 2000, size: 0.4, box: [0.1, 0.3, 0.8, 0.4] },
  ])
  const out = placeTexts(t, piecesOf(t), ids())
  assert.equal(out[0].size, MIN_TEXT_PX)
  assert.ok(out[1].size! <= MAX_TEXT_PX && out[1].size! >= 120, JSON.stringify(out[1]))
})

test('two texts side by side in the reel are not put on top of each other by the move into the safe area', () => {
  const t = tpl([[0, 3000]], [
    { start_ms: 0, end_ms: 2000, box: [0.3, 0.03, 0.3, 0.04] },               // both above the safe top
    { start_ms: 0, end_ms: 2000, box: [0.3, 0.08, 0.3, 0.04] },
  ])
  const out = placeTexts(t, piecesOf(t), ids())
  assert.equal(out.length, 2)
  for (const o of out) assert.ok(inSafe(o), JSON.stringify(o))
  assert.ok(!hits(boxOf(out[0]), boxOf(out[1])), JSON.stringify(out))
})

test('many short texts one after another in one place become one text over their whole time', () => {
  const words = Array.from({ length: 40 }, (_, i) => ({
    start_ms: i * 500, end_ms: i * 500 + 480, box: [0.5 - (0.1 + (i % 5) * 0.06) / 2, 0.62 + (i % 3) * 0.004, 0.2 + (i % 5) * 0.06, 0.04] as Box,
  }))
  const t = tpl([[0, 10_000], [10_000, 20_000]], [...words, { start_ms: 0, end_ms: 20_000, box: [0.1, 0.2, 0.8, 0.06] }])
  const out = placeTexts(t, piecesOf(t), ids())
  assert.equal(out.length, 2, JSON.stringify(out.map(o => [o.start_ms, o.end_ms, o.y])))
  const low = out.find(o => o.y! > 0.5)!
  assert.equal(low.start_ms, 0); assert.equal(low.end_ms, 19_980)
})

test('the same input gives the same texts, ids only from newId', () => {
  const t = tpl([[0, 2000], [2000, 4000]], [{ start_ms: 100, end_ms: 900 }, { start_ms: 2100, end_ms: 3900, box: [0.1, 0.7, 0.5, 0.05] }])
  const a = placeTexts(t, piecesOf(t), ids()), b = placeTexts(t, piecesOf(t), ids())
  assert.deepEqual(a, b)
  assert.deepEqual(a.map(o => o.id), ['t1', 't2'])
})

test('no pieces or no texts give no texts', () => {
  const t = tpl([[0, 2000]], [{}])
  assert.deepEqual(placeTexts(t, [], ids()), [])
  assert.deepEqual(placeTexts({ ...t, texts: [] }, piecesOf(t), ids()), [])
})

const REAL = 'C:/dev/Shortcut/use-template/out'
const reels = [...['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10'].map(n => `${REAL}/final/${n}_template.json`),
  ...['r11', 'r12', 'r13', 'r14', 'r15'].map(n => `${REAL}/fair2/${n}_template.json`)].filter(existsSync)
test('the real templates (r1-r15): a few texts each, all inside the safe area and the clip, none newly on top of another', { skip: !reels.length }, () => {
  for (const f of reels) {
    const t = cleanTemplate(JSON.parse(readFileSync(f, 'utf8')).template)!
    const ps = piecesOf(t)
    const out = placeTexts(t, ps, ids())
    const end = ps[ps.length - 1].end_ms
    assert.ok(out.length <= MAX_TEXTS, `${f}: ${out.length} texts from ${t.texts.length}`)
    for (const o of out) {
      assert.ok(inSafe(o), `${f}: ${JSON.stringify(o)}`)
      assert.ok(o.start_ms >= 0 && o.end_ms <= end && o.end_ms > o.start_ms, `${f}: ${JSON.stringify(o)}`)
      assert.ok(o.size! >= MIN_TEXT_PX && o.size! <= MAX_TEXT_PX)
    }
  }
})

// ── r10's first export on QA (28 Dec): "Your text" broke inside the word; texts on the captions and on the face ──

/** "Your text" in one line at its size: a bold font's letters are at most CHAR_EM wide on average */
const oneLine = (o: { w?: number | null; size: number | null }) => (o.w ?? 0) * 1080 >= PLACEHOLDER.length * CHAR_EM * o.size! - 1e-6
const lineBox = (o: { x: number | null; y: number | null; w?: number | null; size: number | null }) => [o.x!, o.y!, o.w ?? 0, o.size! * 1.15 / 1920] as Box
const on = (o: { start_ms: number; end_ms: number }, b: Busy) => o.start_ms < b.end_ms && b.start_ms < o.end_ms && hits(lineBox(o as never), b.box)

test('"Your text" always fits on one line: a small word box widens round its own middle, inside the safe area', () => {
  const t = tpl([[0, 3000]], [
    { start_ms: 0, end_ms: 700, box: [0.413, 0.14, 0.113, 0.04], size: 0.04 },          // r10 at 1 s: "Yo / ur / tex"
    { start_ms: 1000, end_ms: 1600, box: [0.8, 0.3, 0.12, 0.04], size: 0.034 },        // a small one at the right edge
  ])
  const out = placeTexts(t, piecesOf(t), ids())
  assert.equal(out.length, 2)
  for (const o of out) { assert.ok(oneLine(o), JSON.stringify(o)); assert.ok(inSafe(o), JSON.stringify(o)) }
  const mid = out[0].x! + out[0].w! / 2
  assert.ok(Math.abs(mid - (0.413 + 0.113 / 2)) < 0.01, `round its middle: ${mid}`)
})

test('a big title too wide for one line even across the safe area gets smaller letters, never broken words', () => {
  const t = tpl([[0, 3000]], [{ start_ms: 0, end_ms: 2000, box: [0.14, 0.14, 0.72, 0.3], size: 0.3 }])
  const [o] = placeTexts(t, piecesOf(t), ids())
  assert.ok(oneLine(o) && inSafe(o), JSON.stringify(o))
  assert.ok(o.size! < MAX_TEXT_PX && o.size! >= MIN_TEXT_PX, JSON.stringify(o))
})

const face: Busy = { what: 'face', start_ms: 0, end_ms: 30_000, box: [0.3, 0.12, 0.4, 0.28] }
const caps: Busy = { what: 'captions', start_ms: 0, end_ms: 30_000, box: [0.1, 0.45, 0.8, 0.07] }

test('a text never lies on the captions: it moves to the nearest free place above or below', () => {
  const t = tpl([[0, 30_000]], [{ start_ms: 25_000, end_ms: 28_000, box: [0.06, 0.47, 0.89, 0.04], size: 0.035, score: 0.9 }])  // r10 at 25-28 s
  const out = placeTexts(t, piecesOf(t), ids(), [face, caps])
  assert.equal(out.length, 1)
  assert.ok(!on(out[0], caps) && !on(out[0], face) && inSafe(out[0]), JSON.stringify(out[0]))
  assert.ok(Math.abs(out[0].y! - 0.47) < 0.12, `nearest: ${out[0].y}`)
})

test('a text moves off the face when there is room, and stays where it was when nothing is in the way', () => {
  const t = tpl([[0, 30_000]], [
    { start_ms: 10_000, end_ms: 12_000, box: [0.3, 0.226, 0.32, 0.06], size: 0.05, score: 0.9 },     // r10 at 11 s, on the face
    { start_ms: 14_000, end_ms: 15_000, box: [0.2, 0.62, 0.6, 0.04], size: 0.04, score: 0.9 },      // free already
  ])
  const out = placeTexts(t, piecesOf(t), ids(), [face, caps])
  assert.equal(out.length, 2)
  assert.ok(!on(out[0], face) && !on(out[0], caps) && inSafe(out[0]), JSON.stringify(out[0]))
  assert.ok(Math.abs(out[1].y! - 0.62) < 1e-3, JSON.stringify(out[1]))
})

test('busy places only count while they are there', () => {
  const t = tpl([[0, 30_000]], [{ start_ms: 1000, end_ms: 2000, box: [0.2, 0.47, 0.6, 0.04], size: 0.04 }])
  const out = placeTexts(t, piecesOf(t), ids(), [{ ...caps, start_ms: 5000, end_ms: 9000 }])
  assert.ok(Math.abs(out[0].y! - 0.47) < 1e-3, JSON.stringify(out[0]))
})

test('two texts at the same time are never put on each other by the move', () => {
  const t = tpl([[0, 30_000]], [
    { start_ms: 1000, end_ms: 3000, box: [0.2, 0.46, 0.6, 0.04], size: 0.04, score: 0.9 },
    { start_ms: 1000, end_ms: 3000, box: [0.2, 0.48, 0.6, 0.04], size: 0.04, score: 0.8 },
  ])
  const out = placeTexts(t, piecesOf(t), ids(), [caps])
  assert.equal(out.length, 2)
  assert.ok(!hits(lineBox(out[0]), lineBox(out[1])), JSON.stringify(out))
  for (const o of out) assert.ok(!on(o, caps), JSON.stringify(o))
})

test('with no free place: an unsure text is left out, a sure one may stay on the face, and no text ever stays on the captions', () => {
  const full = (what: Busy['what']): Busy => ({ what, start_ms: 0, end_ms: 30_000, box: [0, 0, 1, 1] })
  const t = tpl([[0, 30_000]], [{ start_ms: 1000, end_ms: 3000, box: [0.2, 0.3, 0.6, 0.04], size: 0.04, score: 0.3 }])
  assert.equal(placeTexts(t, piecesOf(t), ids(), [full('face')]).length, 0, 'unsure: left out')
  const sure = tpl([[0, 30_000]], [{ start_ms: 1000, end_ms: 3000, box: [0.2, 0.3, 0.6, 0.04], size: 0.04, score: 0.9 }])
  assert.equal(placeTexts(sure, piecesOf(sure), ids(), [full('face')]).length, 1, 'sure: kept on the face')
  assert.equal(placeTexts(sure, piecesOf(sure), ids(), [full('captions')]).length, 0, 'never on the captions')
})
