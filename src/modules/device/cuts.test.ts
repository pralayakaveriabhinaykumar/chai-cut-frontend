import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { colourHistogram, histogramDistance, CutDetector, CUTS_W, CUTS_H } from './cuts'
import { checkDeviceResult } from './validate'

const solid = (r: number, g: number, b: number, w = CUTS_W, h = CUTS_H) => {
  const px = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 255 }
  return px
}

test('histogram distance: the same picture 0, a wholly different one 1', () => {
  const a = colourHistogram(solid(200, 30, 30))
  assert.equal(histogramDistance(a, a), 0)
  assert.equal(histogramDistance(a, colourHistogram(solid(20, 30, 220))), 1)
  const half = solid(200, 30, 30)
  for (let i = 0; i < half.length / 2; i += 4) { half[i] = 20; half[i + 2] = 220 }
  assert.ok(Math.abs(histogramDistance(a, colourHistogram(half)) - 0.5) < 0.01)
})

test('a change of picture is a cut at the first frame of the new shot; steady change is not', () => {
  const d = new CutDetector()
  const red = colourHistogram(solid(200, 30, 30)), blue = colourHistogram(solid(20, 30, 220))
  for (let i = 0; i < 10; i++) d.push(i * 40, red)
  for (let i = 10; i < 20; i++) d.push(i * 40, blue)
  assert.deepEqual(d.result().cuts_ms, [400])
  // a slow fade: every frame a little different from the last → no cut
  const f = new CutDetector()
  for (let i = 0; i <= 50; i++) f.push(i * 40, colourHistogram(solid(Math.round(200 - i * 3.6), 30, Math.round(30 + i * 3.8))))
  assert.deepEqual(f.result().cuts_ms, [])
})

test('cuts at time 0 are not cuts; results pass the endpoint check', () => {
  const d = new CutDetector()
  d.push(0, colourHistogram(solid(0, 0, 0)))
  d.push(40, colourHistogram(solid(255, 255, 255)))
  const r = d.result()
  assert.deepEqual(r.cuts_ms, [40])
  assert.equal(checkDeviceResult({ task: 'cuts', version: 1, data: r }, 1000, '11111111-2222-4333-8444-555555555555').ok, true)
})

// ── Against the worker's cut detection (ai_edit.ts detectCuts: FFmpeg scdet) on a made-up video ──
const FFMPEG = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()

test('cuts match the worker (FFmpeg scdet) within 2 frames on a generated video', { skip: FFMPEG ? false : 'ffmpeg not installed' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'cuts-'))
  try {
    const file = join(dir, 'shots.mp4')
    // four shots of 3 s at 25 fps: moving test card, moving colour bars, a zooming fractal, a moving gradient
    const shots = ['testsrc2=s=640x360:r=25:d=3', 'smptehdbars=s=640x360:r=25:d=3', 'mandelbrot=s=640x360:r=25', 'gradients=s=640x360:r=25:d=3:speed=0.05']
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...shots.flatMap(s => ['-f', 'lavfi', '-t', '3', '-i', s]),
      '-filter_complex', '[0:v]format=yuv420p[a];[1:v]format=yuv420p,hue=h=t*40[b];[2:v]format=yuv420p[c];[3:v]format=yuv420p[d];[a][b][c][d]concat=n=4:v=1[o]',
      '-map', '[o]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file])
    // the worker's way (detectCuts)
    const log = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-an', '-vf', 'scale=320:-1,scdet=threshold=10', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
    const server = [...new Set([...log.matchAll(/lavfi\.scd\.time:\s*([\d.]+)/g)].map(m => Math.round(parseFloat(m[1]) * 1000)))].sort((a, b) => a - b)
    // the device's way: every frame, small, through the detector
    const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-vf', `scale=${CUTS_W}:${CUTS_H}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 })
    const size = CUTS_W * CUTS_H * 4
    const d = new CutDetector()
    for (let i = 0; i * size < raw.length; i++) d.push(i * 40, colourHistogram(new Uint8ClampedArray(raw.buffer, raw.byteOffset + i * size, size)))
    const device = d.result().cuts_ms
    assert.deepEqual(server, [3000, 6000, 9000], `server cuts ${server}`)
    assert.equal(device.length, server.length, `device ${device} vs server ${server}`)
    device.forEach((t, i) => assert.ok(Math.abs(t - server[i]) <= 80, `cut ${t} vs ${server[i]}`))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
