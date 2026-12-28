import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PIECE_MS, CLIP_PAD_MS, copyMode, piecesForRange, clipCopyRange, nearestFirst, pieceAt,
  pieceTimeS, originalTimeS, wantedHeight, opfsKey, opfsFileName, parsePieceRange, pieceKey,
  missingPieces, MAX_PIECES_PER_REQUEST,
} from './copyPieces'

test('switch: unset, empty, garbage and "full" are full (today); only "range" is range', () => {
  assert.equal(copyMode(undefined), 'full')
  assert.equal(copyMode(''), 'full')
  assert.equal(copyMode('full'), 'full')
  assert.equal(copyMode('RANGE '), 'full')
  assert.equal(copyMode('on'), 'full')
  assert.equal(copyMode('range'), 'range')
})

test('grid: pieces are 60 s, aligned at multiples of 60 s from 0', () => {
  assert.equal(PIECE_MS, 60_000)
  assert.deepEqual(piecesForRange(65_000, 130_000, 600_000), [
    { start_ms: 60_000, end_ms: 120_000 },
    { start_ms: 120_000, end_ms: 180_000 },
  ])
  // (a range exactly on the grid: the piece starting at its end is not included)
  assert.deepEqual(piecesForRange(60_000, 120_000, 600_000), [{ start_ms: 60_000, end_ms: 120_000 }])
})

test('grid: the last piece is shorter (ends at the video length)', () => {
  assert.deepEqual(piecesForRange(100_000, 200_000, 150_500), [
    { start_ms: 60_000, end_ms: 120_000 },
    { start_ms: 120_000, end_ms: 150_500 },
  ])
})

test('grid: nothing below 0, nothing past the length; empty and bad ranges give nothing', () => {
  assert.deepEqual(piecesForRange(-90_000, 10_000, 600_000), [{ start_ms: 0, end_ms: 60_000 }])
  assert.deepEqual(piecesForRange(590_000, 900_000, 600_000), [{ start_ms: 540_000, end_ms: 600_000 }])
  assert.deepEqual(piecesForRange(700_000, 900_000, 600_000), [])
  assert.deepEqual(piecesForRange(50_000, 50_000, 600_000), [])
  assert.deepEqual(piecesForRange(60_000, 10_000, 600_000), [])
  assert.deepEqual(piecesForRange(0, 10_000, 0), [])
  assert.deepEqual(piecesForRange(0, 10_000, NaN), [])
  assert.deepEqual(piecesForRange(NaN, 10_000, 600_000), [])
})

test('grid: a very short video is one short piece', () => {
  assert.deepEqual(piecesForRange(0, 2_500, 2_500), [{ start_ms: 0, end_ms: 2_500 }])
})

test('a clip asks for its range ± 30 s, kept inside the video', () => {
  assert.equal(CLIP_PAD_MS, 30_000)
  assert.deepEqual(clipCopyRange(100_000, 160_000, 3_600_000), { from_ms: 70_000, to_ms: 190_000 })
  assert.deepEqual(clipCopyRange(10_000, 12_000, 3_600_000), { from_ms: 0, to_ms: 42_000 })
  assert.deepEqual(clipCopyRange(3_590_000, 3_600_000, 3_600_000), { from_ms: 3_560_000, to_ms: 3_600_000 })
  // (a 2 s clip: one piece, or two when it sits near a grid line)
  const r = clipCopyRange(200_000, 202_000, 3_600_000)
  assert.deepEqual(piecesForRange(r.from_ms, r.to_ms, 3_600_000).map(p => p.start_ms), [120_000, 180_000])
})

test('3-hour video opened at 1:45:00: the pieces near the playhead come first', () => {
  const dur = 3 * 3_600_000
  const at = 105 * 60_000
  const ps = nearestFirst(piecesForRange(at - 30_000 - 120_000, at + 150_000, dur), at)
  assert.equal(ps[0].start_ms, at)            // the one holding the playhead
  assert.equal(ps[1].start_ms, at - 60_000)   // then the neighbours, closest first
  assert.equal(ps[2].start_ms, at + 60_000)
  // (no piece lost or doubled)
  assert.equal(new Set(ps.map(p => p.start_ms)).size, ps.length)
})

test('piece choice: a ready piece holding the time, the wanted height first; none → the original', () => {
  const pieces = [
    { start_ms: 0, end_ms: 60_000, height: 1080, status: 'ready' as const, url: 'a1080' },
    { start_ms: 0, end_ms: 60_000, height: 720, status: 'ready' as const, url: 'a720' },
    { start_ms: 60_000, end_ms: 120_000, height: 1080, status: 'making' as const },
    { start_ms: 120_000, end_ms: 180_000, height: 720, status: 'ready' as const, url: 'c720' },
    { start_ms: 180_000, end_ms: 240_000, height: 1080, status: 'ready' as const },  // (no url: not usable)
  ]
  assert.equal(pieceAt(pieces, 30_000, 1080)?.url, 'a1080')
  assert.equal(pieceAt(pieces, 30_000, 720)?.url, 'a720')
  assert.equal(pieceAt(pieces, 90_000, 1080), null)           // not ready: original
  assert.equal(pieceAt(pieces, 150_000, 1080)?.url, 'c720')   // only the other height: still better than nothing
  assert.equal(pieceAt(pieces, 200_000, 1080), null)
  assert.equal(pieceAt(pieces, 60_000, 1080), null)           // (start inclusive, end exclusive)
  assert.equal(pieceAt(pieces, 59_999, 1080)?.url, 'a1080')
})

test('offset maths: the piece\'s own time 0 is start_ms on the original', () => {
  const p = { start_ms: 120_000, end_ms: 180_000 }
  assert.equal(pieceTimeS(125_500, p), 5.5)
  assert.equal(originalTimeS(5.5, p), 125.5)
  // round trip keeps the time, so captions stay where they were across a switch
  for (const ms of [120_000, 120_001, 150_033, 179_999]) assert.ok(Math.abs(originalTimeS(pieceTimeS(ms, p), p) * 1000 - ms) < 1e-6)
  // never a negative time in the piece
  assert.equal(pieceTimeS(100_000, p), 0)
})

test('slow connection (< 6 Mbit/s) asks for 720; fast or unknown asks for 1080', () => {
  assert.equal(wantedHeight(undefined), 1080)
  assert.equal(wantedHeight(null), 1080)
  assert.equal(wantedHeight(10), 1080)
  assert.equal(wantedHeight(6), 1080)
  assert.equal(wantedHeight(5.9), 720)
  assert.equal(wantedHeight(0.4), 720)
  assert.equal(wantedHeight(0), 1080)   // (0 = the browser doesn't know: not treated as slow)
  assert.equal(wantedHeight(NaN), 1080)
})

test('device copy key: videoId:start:end:height, and a safe file name', () => {
  assert.equal(opfsKey('v1', 70_000, 190_000, 1080), 'v1:70000:190000:1080')
  assert.equal(opfsFileName('v1', 70_000, 190_000, 1080), 'copy_v1_70000_190000_1080.mp4')
  assert.equal(opfsKey('v1', 70_000.4, 190_000.6, 720), 'v1:70000:190001:720')
  assert.ok(!/[/\\:]/.test(opfsFileName('a/b', 0, 1, 720)))
  assert.equal(pieceKey({ start_ms: 0, end_ms: 60_000, height: 720 }), '0:60000:720')
})

test('POST body check: whole ms, from < to, height 1080 (default) or 720', () => {
  assert.deepEqual(parsePieceRange({ from_ms: 1000, to_ms: 2000 }), { from_ms: 1000, to_ms: 2000, height: 1080, at_ms: 1000 })
  assert.deepEqual(parsePieceRange({ from_ms: 1000.7, to_ms: 2000, height: 720, at_ms: 1500 }), { from_ms: 1000, to_ms: 2000, height: 720, at_ms: 1500 })
  assert.equal(parsePieceRange({ from_ms: 2000, to_ms: 1000 }), null)
  assert.equal(parsePieceRange({ from_ms: -5, to_ms: 1000 }), null)
  assert.equal(parsePieceRange({ from_ms: '0', to_ms: 1000 }), null)
  assert.equal(parsePieceRange({ from_ms: 0, to_ms: 1000, height: 2160 }), null)
  assert.equal(parsePieceRange(null), null)
  assert.equal(parsePieceRange({ from_ms: 0, to_ms: Infinity }), null)
})

test('missing pieces: the grid minus rows already there (a failed one is asked again), nearest first, capped', () => {
  const grid = piecesForRange(0, 600_000, 600_000)
  const rows = [
    { start_ms: 0, end_ms: 60_000, height: 1080, status: 'ready' },
    { start_ms: 60_000, end_ms: 120_000, height: 1080, status: 'failed' },
    { start_ms: 120_000, end_ms: 180_000, height: 720, status: 'ready' },   // other height: still missing at 1080
    { start_ms: 180_000, end_ms: 240_000, height: 1080, status: 'making' },
  ]
  const m = missingPieces(grid, rows, 1080, 130_000)
  assert.deepEqual(m.map(p => p.start_ms), [120_000, 60_000, 240_000, 300_000, 360_000, 420_000, 480_000, 540_000])
  const many = piecesForRange(0, 3 * 3_600_000, 3 * 3_600_000)
  assert.equal(missingPieces(many, [], 1080, 0).length, MAX_PIECES_PER_REQUEST)
})

// ── T033: which source the player shows ──
import { decideSource, nextAsk, END_MARGIN_MS, type Source } from './copyPieces'

const ORIG: Source = { kind: 'original' }
const rp = (s: number, h = 1080, url = `u${s}_${h}`) => ({ start_ms: s, end_ms: s + 60_000, height: h, status: 'ready' as const, url })
const asSrc = (p: ReturnType<typeof rp>): Source => ({ kind: 'piece', url: p.url, start_ms: p.start_ms, end_ms: p.end_ms, height: p.height })
const D = 600_000

test('source: no ready piece → the original (stays); a piece ready at the playhead → switch to it', () => {
  assert.equal(decideSource([], 30_000, 1080, ORIG, { playing: false, durationMs: D }), null)
  const p = rp(0)
  assert.deepEqual(decideSource([p], 30_000, 1080, ORIG, { playing: false, durationMs: D }), asSrc(p))
  assert.deepEqual(decideSource([p], 30_000, 1080, ORIG, { playing: true, durationMs: D }), asSrc(p))
})

test('source: playing on the original with under 2 s left of the ready piece → not worth a switch', () => {
  assert.equal(decideSource([rp(0)], 58_500, 1080, ORIG, { playing: true, durationMs: D }), null)
  assert.deepEqual(decideSource([rp(0)], 58_500, 1080, ORIG, { playing: false, durationMs: D }), asSrc(rp(0)))
})

test('source: on a piece holding the playhead → kept (no reload)', () => {
  const p = rp(60_000)
  assert.equal(decideSource([p], 70_000, 1080, asSrc(p), { playing: true, durationMs: D }), null)
  assert.equal(decideSource([p], 70_000, 1080, asSrc(p), { playing: false, durationMs: D }), null)
})

test('source: playing near the piece end → the next ready piece, or the original, before the file runs out', () => {
  const a = rp(60_000), b = rp(120_000)
  const near = 120_000 - END_MARGIN_MS + 10
  assert.deepEqual(decideSource([a, b], near, 1080, asSrc(a), { playing: true, durationMs: D }), asSrc(b))
  assert.deepEqual(decideSource([a], near, 1080, asSrc(a), { playing: true, durationMs: D }), ORIG)
  // (paused there: kept)
  assert.equal(decideSource([a], near, 1080, asSrc(a), { playing: false, durationMs: D }), null)
  // (the video's own last piece: its end is the video's end, kept)
  const last = { start_ms: 540_000, end_ms: D, height: 1080, status: 'ready' as const, url: 'last' }
  assert.equal(decideSource([last], D - 100, 1080, { kind: 'piece', url: 'last', start_ms: 540_000, end_ms: D, height: 1080 }, { playing: true, durationMs: D }), null)
})

test('source: a seek outside the piece → the piece there, or the original', () => {
  const a = rp(60_000), c = rp(300_000)
  assert.deepEqual(decideSource([a, c], 310_000, 1080, asSrc(a), { playing: false, durationMs: D }), asSrc(c))
  assert.deepEqual(decideSource([a, c], 200_000, 1080, asSrc(a), { playing: false, durationMs: D }), ORIG)
})

test('source: paused on the other height while the wanted one is ready → the wanted one; playing → kept', () => {
  const low = rp(0, 720), high = rp(0, 1080)
  assert.deepEqual(decideSource([low, high], 10_000, 1080, asSrc(low), { playing: false, durationMs: D }), asSrc(high))
  assert.equal(decideSource([low, high], 10_000, 1080, asSrc(low), { playing: true, durationMs: D }), null)
})

test('source: the piece playing disappeared from the list (failed / link expired) → re-chosen', () => {
  const a = rp(0)
  assert.deepEqual(decideSource([], 10_000, 1080, asSrc(a), { playing: true, durationMs: D }), ORIG)
})

test('more on demand: the playhead with no piece asked for → ask from 30 s before to 90 s after', () => {
  const asked = [{ from_ms: 70_000, to_ms: 190_000 }]
  assert.equal(nextAsk(asked, 100_000, D), null)                                   // inside what was asked
  assert.deepEqual(nextAsk(asked, 250_000, D), { from_ms: 220_000, to_ms: 340_000 })   // dragged / jumped past it
  assert.deepEqual(nextAsk([], 10_000, D), { from_ms: 0, to_ms: 100_000 })
  assert.deepEqual(nextAsk([], D - 1000, D), { from_ms: D - 31_000, to_ms: D })
  assert.equal(nextAsk([], 700_000, D), null)                                       // past the end
})
