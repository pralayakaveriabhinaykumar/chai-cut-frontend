import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SilenceScanner, SILENCE_NOISE_DB } from './silence'
import { checkDeviceResult } from './validate'

const RATE = 1000 // samples a second in the small tests: 1 sample = 1 ms
const loud = (ms: number) => Float32Array.from({ length: ms }, (_, i) => (i % 2 ? 0.5 : -0.5))
const quiet = (ms: number, level = 0) => Float32Array.from({ length: ms }, (_, i) => (i % 2 ? level : -level))

test('quiet stretches of at least 0.6 s are silences; shorter ones are not', () => {
  const s = new SilenceScanner(RATE)
  for (const part of [loud(1000), quiet(800), loud(500), quiet(300), loud(500), quiet(2000)]) s.push([part])
  assert.deepEqual(s.result().silences, [{ start_ms: 1000, end_ms: 1800 }, { start_ms: 3100, end_ms: 5100 }])
})

test('below -35 dB counts as quiet (room noise), above it does not', () => {
  const s = new SilenceScanner(RATE)
  const under = 10 ** ((SILENCE_NOISE_DB - 3) / 20), over = 10 ** ((SILENCE_NOISE_DB + 3) / 20)
  for (const part of [loud(500), quiet(1000, under), loud(500), quiet(1000, over), loud(500)]) s.push([part])
  assert.deepEqual(s.result().silences, [{ start_ms: 500, end_ms: 1500 }])
})

test('stereo: quiet only where every channel is quiet; chunks can split anywhere', () => {
  const s = new SilenceScanner(RATE)
  const left = new Float32Array([...loud(500), ...quiet(1500), ...loud(500)])
  const right = new Float32Array([...loud(500), ...quiet(700), ...loud(300), ...quiet(500), ...loud(500)])
  for (let i = 0; i < left.length; i += 333) s.push([left.subarray(i, i + 333), right.subarray(i, i + 333)])
  assert.deepEqual(s.result().silences, [{ start_ms: 500, end_ms: 1200 }])
})

test('the result passes the endpoint check', () => {
  const s = new SilenceScanner(RATE)
  for (const part of [quiet(700), loud(500), quiet(900)]) s.push([part])
  const data = s.result()
  assert.deepEqual(data.silences, [{ start_ms: 0, end_ms: 700 }, { start_ms: 1200, end_ms: 2100 }])
  assert.equal(checkDeviceResult({ task: 'silence', version: 1, data }, 2100, '11111111-2222-4333-8444-555555555555').ok, true)
})

// ── Against the worker's silence job (jobs/silence.ts: FFmpeg silencedetect) on a generated file ──
const FFMPEG = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()

/** worker jobs/silence.ts parseSilences, as it is there */
function parseSilences(log: string, durationMs: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let start: number | null = null
  for (const line of log.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line)
    if (s) { start = Math.max(0, parseFloat(s[1]) * 1000); continue }
    const e = /silence_end:\s*(-?[\d.]+)/.exec(line)
    if (e && start !== null) {
      const end = Math.min(durationMs, parseFloat(e[1]) * 1000)
      if (end > start) out.push([Math.round(start), Math.round(end)])
      start = null
    }
  }
  if (start !== null && durationMs > start) out.push([Math.round(start), Math.round(durationMs)])
  return out
}

test('same silences ±50 ms as the worker\'s silence job, on a generated AAC file', { skip: FFMPEG ? false : 'ffmpeg not installed' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'sil-'))
  try {
    const file = join(dir, 'speech.m4a')
    // tone 2 s, silence 1 s, tone 1.5 s, short gap 0.3 s, tone 1 s, room noise (-50 dB) 2 s, tone 1 s, silence 1.2 s
    const parts = [['sine=f=300:d=2'], ['anullsrc=d=1'], ['sine=f=500:d=1.5'], ['anullsrc=d=0.3'], ['sine=f=400:d=1'],
      ['anoisesrc=d=2:a=0.003'], ['sine=f=600:d=1'], ['anullsrc=d=1.2']]
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
      ...parts.flatMap(([p]) => ['-f', 'lavfi', '-i', p.startsWith('anullsrc') ? `anullsrc=r=48000:cl=stereo,atrim=duration=${p.split('=')[2]}` : `${p}:${p.startsWith('sine') ? 'sample_rate=48000' : 'r=48000'}`]),
      '-filter_complex', `${parts.map((_, i) => `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`).join(';')};${parts.map((_, i) => `[a${i}]`).join('')}concat=n=${parts.length}:v=0:a=1[o]`,
      '-map', '[o]', '-c:a', 'aac', '-b:a', '128k', file])
    const durMs = 10_000
    const log = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'silencedetect=noise=-35dB:d=0.6', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
    const server = parseSilences(log, durMs)
    // the device's way: the decoded sound (here FFmpeg's decode, in the browser AudioDecoder's), in chunks
    const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-f', 'f32le', '-acodec', 'pcm_f32le', '-ac', '2', '-ar', '48000', '-'], { maxBuffer: 1 << 28 })
    const all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
    const s = new SilenceScanner(48_000)
    const CHUNK = 1024
    for (let i = 0; i < all.length / 2; i += CHUNK) {
      const n = Math.min(CHUNK, all.length / 2 - i)
      const l = new Float32Array(n), r = new Float32Array(n)
      for (let k = 0; k < n; k++) { l[k] = all[(i + k) * 2]; r[k] = all[(i + k) * 2 + 1] }
      s.push([l, r])
    }
    const device = s.result().silences.map(x => [x.start_ms, x.end_ms])
    assert.equal(server.length, 3, `server ${JSON.stringify(server)}`)
    assert.equal(device.length, server.length, `device ${JSON.stringify(device)} vs server ${JSON.stringify(server)}`)
    device.forEach(([a, b], i) => {
      assert.ok(Math.abs(a - server[i][0]) <= 50, `start ${a} vs ${server[i][0]}`)
      assert.ok(Math.abs(b - Math.min(server[i][1], s.lengthMs)) <= 50, `end ${b} vs ${server[i][1]}`)
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
