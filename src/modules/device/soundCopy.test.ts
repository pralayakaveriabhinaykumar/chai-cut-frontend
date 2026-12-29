import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, openAsBlob, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copySound, type FileLike } from './soundCopy'

// Spec 015 T011: the sound track copied out of an MP4 / MOV as it is (no decoding), as an .m4a.
// Checked against ffmpeg's own `-vn -c:a copy` on small files made here with the local ffmpeg:
// the same audio packets (size, time and bytes), the same length, ffprobe reads it as AAC.
//   npx tsx --test src/modules/device/soundCopy.test.ts      (skipped when ffmpeg is not installed)

const FFMPEG = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); execFileSync('ffprobe', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()
const opts = { skip: FFMPEG ? false : 'ffmpeg / ffprobe not installed' }
let dir = ''
const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args])
const SRC_V = ['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=30']
const sine = (hz: number, sr: number) => ['-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=${sr}`]

before(() => {
  if (!FFMPEG) return
  dir = mkdtempSync(join(tmpdir(), 'soundcopy-'))
  const v = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast']
  ff(...SRC_V, ...sine(440, 48000), '-t', '5', ...v, '-c:a', 'aac', '-b:a', '128k', join(dir, 'a.mp4'))
  ff(...SRC_V, ...sine(300, 44100), '-t', '4', ...v, '-c:a', 'aac', join(dir, 'a.mov'))
  ff(...SRC_V, ...sine(500, 48000), '-t', '3', ...v, '-c:a', 'aac', '-movflags', '+faststart', join(dir, 'fast.mp4'))
  ff(...SRC_V, '-t', '3', ...v, join(dir, 'nosound.mp4'))
  ff(...SRC_V, ...sine(440, 48000), '-t', '3', ...v, '-c:a', 'aac', join(dir, 'a.mkv'))
  ff(...SRC_V, ...sine(440, 48000), '-t', '3', ...v, '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov', join(dir, 'frag.mp4'))
  // two sound tracks: the first one is copied
  ff(...SRC_V, ...sine(440, 48000), ...sine(880, 22050), '-t', '3', '-map', '0:v', '-map', '1:a', '-map', '2:a', ...v, '-c:a', 'aac', join(dir, 'two.mp4'))
  // sound only (an .m4a picked as it is)
  ff(...sine(440, 48000), '-t', '2', '-c:a', 'aac', join(dir, 'only.m4a'))
  writeFileSync(join(dir, 'junk.mp4'), Buffer.from('this is not a video at all, just some text that is long enough'))
})
after(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

interface Packet { size: string; pts: string; dur: string; hash: string }
function packets(path: string, stream = 'a:0'): Packet[] {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', stream, '-show_packets', '-show_data_hash', 'MD5',
    '-show_entries', 'packet=size,pts,duration,data_hash', '-of', 'csv=p=0', path]).toString().trim().split('\n')
  return out.map(l => { const [pts, dur, size, hash] = l.split(','); return { pts, dur, size, hash } })
}
function probe(path: string) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path]).toString()) as {
    format: { duration: string; format_name: string }; streams: Array<{ codec_type: string; codec_name: string; sample_rate: string; channels: number }>
  }
}
async function copyTo(name: string, src = name) {
  const blob = await openAsBlob(join(dir, src))
  const r = await copySound(blob)
  if (!r.ok) return { r, out: '' }
  const out = join(dir, `${name}.out.m4a`)
  writeFileSync(out, Buffer.from(await r.blob.arrayBuffer()))
  return { r, out }
}
function reference(src: string, stream = '0:a:0') {
  const out = join(dir, `${src}.ref.m4a`)
  ff('-i', join(dir, src), '-map', stream, '-vn', '-c:a', 'copy', out)
  return out
}

async function sameAsFfmpeg(src: string) {
  const { r, out } = await copyTo(src)
  assert.ok(r.ok, `copy failed: ${JSON.stringify(r)}`)
  const ref = reference(src)
  const p = probe(out)
  assert.equal(p.streams.length, 1)
  assert.equal(p.streams[0].codec_type, 'audio')
  assert.equal(p.streams[0].codec_name, 'aac')
  assert.equal(p.streams[0].sample_rate, probe(ref).streams[0].sample_rate)
  assert.equal(p.streams[0].channels, probe(ref).streams[0].channels)
  // the same packets: bytes, sizes, times
  assert.deepEqual(packets(out), packets(ref))
  // the same length, within one AAC frame (1024 samples)
  const frame = 1024 / Number(p.streams[0].sample_rate)
  assert.ok(Math.abs(Number(p.format.duration) - Number(probe(ref).format.duration)) <= frame, `${p.format.duration} vs ${probe(ref).format.duration}`)
  assert.ok(Math.abs(r.durationMs / 1000 - Number(probe(ref).format.duration)) <= frame, `durationMs ${r.durationMs}`)
  assert.equal(r.blob.type, 'audio/mp4')
  // ffmpeg decodes all of it without an error
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out, '-f', 'null', '-'])
  return { r, out }
}

test('MP4 with AAC: the same packets as ffmpeg -c:a copy, same length', opts, async () => { await sameAsFfmpeg('a.mp4') })
test('MOV (QuickTime sound description): the same packets as ffmpeg -c:a copy', opts, async () => { await sameAsFfmpeg('a.mov') })
test('moov at the front (faststart) works too', opts, async () => { await sameAsFfmpeg('fast.mp4') })
test('an .m4a with only sound is copied as it is', opts, async () => { await sameAsFfmpeg('only.m4a') })

test('two sound tracks: the first is copied', opts, async () => {
  const { r, out } = await copyTo('two.mp4')
  assert.ok(r.ok)
  assert.deepEqual(packets(out), packets(reference('two.mp4', '0:a:0')))
})

test('no sound track → no-sound', opts, async () => {
  const { r } = await copyTo('nosound.mp4')
  assert.deepEqual(r, { ok: false, reason: 'no-sound' })
})
test('MKV → not-supported (today\'s path)', opts, async () => {
  const { r } = await copyTo('a.mkv')
  assert.deepEqual(r, { ok: false, reason: 'not-supported' })
})
test('fragmented MP4 → not-supported', opts, async () => {
  const { r } = await copyTo('frag.mp4')
  assert.deepEqual(r, { ok: false, reason: 'not-supported' })
})
test('not a video → not-supported', opts, async () => {
  const { r } = await copyTo('junk.mp4')
  assert.deepEqual(r, { ok: false, reason: 'not-supported' })
})
test('a file cut off in the middle → error, nothing returned', opts, async () => {
  const full = await openAsBlob(join(dir, 'a.mp4'))
  const half = full.slice(0, Math.floor(full.size * 0.6))
  const r = await copySound(half)
  assert.equal(r.ok, false)
})
test('an empty file → not-supported', async () => {
  const r = await copySound(new Blob([]))
  assert.deepEqual(r, { ok: false, reason: 'not-supported' })
})

test('reads the file in pieces: only box headers and the moov are read, never the media data', opts, async () => {
  const blob = await openAsBlob(join(dir, 'a.mp4'))
  let read = 0
  let biggest = 0
  const counting = (b: Blob): FileLike => ({
    size: b.size,
    slice: (s?: number, e?: number) => {
      const part = b.slice(s, e)
      return Object.assign(part, {
        arrayBuffer: async () => { read += part.size; biggest = Math.max(biggest, part.size); return Blob.prototype.arrayBuffer.call(part) },
      })
    },
  })
  const r = await copySound(counting(blob))
  assert.ok(r.ok)
  const moovBytes = 8000 // the moov of this 5 s file is ≈7 KB
  assert.ok(read < moovBytes + 2000, `read ${read} bytes of ${blob.size}`)
  assert.ok(read < blob.size / 5)
})

test('a cancelled copy returns error', opts, async () => {
  const c = new AbortController()
  c.abort()
  const r = await copySound(await openAsBlob(join(dir, 'a.mp4')), { signal: c.signal })
  assert.deepEqual(r, { ok: false, reason: 'error' })
})

// A 2-hour file: memory stays flat (only the sample tables are held). Slow (≈1 min to make): opt in.
test('2-hour file: copied with memory well under 100 MB', { skip: !FFMPEG ? 'no ffmpeg' : process.env.SOUND_LONG ? false : 'set SOUND_LONG=1' }, async () => {
  const src = join(dir, 'long.mp4')
  ff('-f', 'lavfi', '-i', 'color=c=black:size=64x64:rate=1', ...sine(440, 48000), '-t', '7200', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', src)
  globalThis.gc?.()
  const base = process.memoryUsage().heapUsed
  let peak = base
  const t = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed) }, 5)
  const r = await copySound(await openAsBlob(src))
  clearInterval(t)
  peak = Math.max(peak, process.memoryUsage().heapUsed)
  assert.ok(r.ok)
  assert.ok(Math.abs(r.durationMs - 7_200_000) < 100, `durationMs ${r.durationMs}`)
  const mb = (peak - base) / 1024 / 1024
  console.log(`[2h] file ${(statSync(src).size / 1024 / 1024).toFixed(0)} MB, heap growth ${mb.toFixed(1)} MB`)
  assert.ok(mb < 100, `heap grew ${mb.toFixed(1)} MB`)
})
