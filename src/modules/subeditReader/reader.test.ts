/**
 * Sub-edit's device reader: the pure parts, pinned to what the server reader does (the lab checks every part
 * against the server on the test clips; these keep the ports from drifting).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterTaps, pyRound, renderSize, toBgr } from './picture'
import { resize } from './resize'
import { resample, toMono } from './sound'
import { fbank, loudness, mfcc } from './soundFeatures'
import { chunks, steady } from './talk'
import { assign, rnd, Tracker } from './tracker'
import { CutFinder3, regionHistograms, share } from './cuts'
import { ctcDecode, minAreaRect } from './text'
import { gridFrames } from './grid'
import { unisalSize } from './scene'

test('reading size: at most 960 on the long side, even, halves to even (media.py render_size)', () => {
  assert.deepEqual(renderSize(1920, 1080), [960, 540])
  assert.deepEqual(renderSize(1920, 886), [960, 444])
  assert.deepEqual(renderSize(848, 478), [848, 478])
  assert.deepEqual(renderSize(1080, 1920, 1920), [1080, 1920])
  assert.equal(pyRound(2.5), 2)
  assert.equal(pyRound(3.5), 4)
})

test('scale taps: each output sums to one; a picture of one colour stays that colour', () => {
  const t = filterTaps(1920, 960)
  for (let i = 0; i < 960; i++) {
    let s = 0
    for (let k = 0; k < t.size; k++) s += t.weights[i * t.size + k]
    assert.ok(Math.abs(s - 1) < 1e-6)
  }
  const W = 64, H = 36
  const f = { width: W, height: H, y: new Uint8Array(W * H).fill(126), u: new Uint8Array(W * H / 4).fill(128), v: new Uint8Array(W * H / 4).fill(128), yStride: W, uvStride: W / 2 }
  const bgr = toBgr(f, 32, 18)
  // limited-range 126 → (126 − 16) · 255 / 219 = 128.08 → 128, grey
  assert.ok(bgr.every(v => v === 128))
})

test('cv2-style resize keeps a flat picture flat and an identity resize identical', () => {
  const src = new Uint8Array(30 * 20 * 3).fill(77)
  for (const interp of ['linear', 'area', 'lanczos4'] as const) assert.ok(resize(src, 30, 20, 3, 13, 9, interp).every(v => v === 77))
  const noise = Uint8Array.from({ length: 12 * 7 }, (_, i) => (i * 37) & 255)
  assert.deepEqual(resize(noise, 12, 7, 1, 12, 7, 'linear'), noise)
})

test('sound: stereo folds as FFmpeg does, (L + R)·√½; 48 kHz → 16 kHz keeps a low tone', () => {
  const m = toMono([Float32Array.of(1, 0.5), Float32Array.of(1, -0.5)])
  assert.ok(Math.abs(m[0] - Math.SQRT2) < 1e-6 && Math.abs(m[1]) < 1e-6)
  const tone = Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000))
  const y = resample(tone, 48000, 16000)
  assert.equal(y.length, 16000)
  for (let i = 200; i < 15800; i += 97) assert.ok(Math.abs(y[i] - Math.sin((2 * Math.PI * 440 * i) / 16000)) < 0.01)
})

test('sound features: shapes as the models were trained on, and loudness in 0–1', () => {
  const x = Float32Array.from({ length: 16000 }, (_, i) => 3000 * Math.sin(i / 7) + (i % 50))
  assert.equal(mfcc(x).length, 99)
  assert.equal(mfcc(x)[0].length, 13)
  assert.equal(fbank(x).length, 98)
  assert.equal(fbank(x)[0].length, 80)
  const l = loudness(x)
  assert.equal(l.length, 50)
  assert.ok(l.every(v => v >= 0 && v <= 1))
})

test('lips reader chunks: 48 at a time, 9 each side only for the neighbours, every item answered once', () => {
  for (const n of [1, 47, 48, 49, 200]) {
    const c = chunks(n)
    assert.equal(c[0][1], 0)
    assert.equal(c[c.length - 1][2], n)
    for (let k = 1; k < c.length; k++) assert.equal(c[k][1], c[k - 1][2])
    for (const [at, , to] of c) assert.ok(to - at <= 48)
  }
  const b = steady([[0, 0, 1, 1], [0, 0, 1, 1], [0.5, 0.5, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1]])
  assert.deepEqual(b[2], [0, 0, 1, 1])
})

test('tracker pairing: the closest faces paired, far ones left; Swift rounding halves away from zero', () => {
  const pairs = assign([[0.1, 0.1, 0.1, 0.1], [0.6, 0.1, 0.1, 0.1]], [[0.61, 0.1, 0.1, 0.1], [0.11, 0.1, 0.1, 0.1], [0.9, 0.9, 0.1, 0.1]])
  assert.deepEqual(pairs.sort(), [[0, 1], [1, 0]])
  assert.equal(rnd(0.00005, 4), 0.0001)
  assert.equal(rnd(-0.00005, 4), -0.0001)
  const t = new Tracker(12, null)
  assert.equal(t.movingFast(0), false)
})

test('cut finder: its rates from the frame rate; the colour change share counts regions', () => {
  const cf = new CutFinder3(40)
  assert.equal(cf.fedMs, 40)
  assert.equal(cf.K, 8)
  const a = new Uint8Array(64 * 36 * 3).fill(0), b = new Uint8Array(64 * 36 * 3).fill(255)
  assert.equal(share(regionHistograms(a, 64, 36), regionHistograms(b, 64, 36)), 1)
  assert.equal(share(regionHistograms(a, 64, 36), regionHistograms(a, 64, 36)), 0)
})

test('text: the minimum-area rectangle of an axis box, and CTC dropping repeats and blanks', () => {
  const r = minAreaRect([[0, 0], [10, 0], [10, 4], [0, 4], [5, 2]])
  assert.equal(r.side, 4)
  const preds = { data: Float32Array.from([0.9, 0.1, 0, /**/ 0.1, 0.9, 0, /**/ 0.1, 0.9, 0, /**/ 0.9, 0.1, 0, /**/ 0, 0.2, 0.8]), dims: [1, 5, 3] }
  const [[text, conf]] = ctcDecode(preds, ['blank', 'a', 'b'])
  assert.equal(text, 'ab')
  assert.ok(Math.abs(conf - 0.85) < 1e-6)
})

test('frames on a steady grid as the fps filter picks them: gaps repeat the frame before', async () => {
  async function* src() { for (const t of [0, 40, 80, 200, 240]) yield { tMs: t } }
  const got: Array<[number, number]> = []
  for await (const g of gridFrames(src(), 0, 280, 25)) got.push([g.tMs, g.frame.tMs])
  assert.deepEqual(got, [[0, 0], [40, 40], [80, 80], [120, 80], [160, 80], [200, 200], [240, 240]])
})

test('UNISAL picks its input size by the picture\'s shape', () => {
  assert.deepEqual(unisalSize(540, 960), [256, 416])
  assert.deepEqual(unisalSize(960, 540), [416, 256])
})
