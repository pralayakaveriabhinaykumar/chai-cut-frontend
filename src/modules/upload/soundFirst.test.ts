import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startSoundFirst, type SoundFirstDeps } from './soundFirst'
import type { DeviceProbe } from '@/modules/device/types'
import type { SoundCopyResult } from '@/modules/device/soundCopy'

// Spec 015 T012: the sound goes first. With the outside world faked: the switch, the probe, the copy, the
// requests.   npx tsx --test src/modules/upload/soundFirst.test.ts

const KEY = 'raw/u1/1766800000000-abcd1234.mp4'
const file = Object.assign(new Blob(['video bytes']), { name: 'talk.mp4', lastModified: 1 }) as unknown as File
const m4a = new Blob(['m4a bytes!'], { type: 'audio/mp4' })
const probe = (sound = true): DeviceProbe => ({
  version: 1, browser: 'chrome', isPhone: false, webcodecs: true, hevcDecode: true, h264Encode: true, memoryGb: 8, cores: 8, saveData: false, batterySaver: false,
  tasks: { sound, faces: true, cuts: true, silence: true, thumbs: true, fingerprint: true, copy: true },
})

function world(o: { spec?: string; copy?: SoundCopyResult | 'throw'; sound?: boolean; lock?: boolean; sign?: number; put?: number | 'hang' | 'throw'; done?: number; putMs?: number } = {}) {
  const calls: string[] = []
  const bodies: Record<string, unknown> = {}
  let released = 0
  const deps: SoundFirstDeps = {
    spec: o.spec ?? 'sound:100',
    async probe() { calls.push('probe'); return probe(o.sound ?? true) },
    async lock() { calls.push('lock'); return o.lock === false ? null : () => { released++ } },
    async copy() { calls.push('copy'); if (o.copy === 'throw') throw new Error('x'); return o.copy ?? { ok: true, blob: m4a, durationMs: 61000 } },
    async fetch(url: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }) {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (typeof init?.body === 'string') bodies[url] = JSON.parse(init.body)
      if (url === '/api/ingest/sound-sign') return new Response(JSON.stringify(o.sign && o.sign >= 400 ? { error: 'no' } : { url: 'https://r2.example/sound?sig', key: 'raw/u1/1766800000000-abcd1234.sound.m4a', headers: { 'Content-Type': 'audio/mp4' } }), { status: o.sign ?? 200 })
      if (url === '/api/ingest/sound-done') return new Response(JSON.stringify(o.done && o.done >= 400 ? { error: 'no' } : { video_id: 'v-early', queued: true }), { status: o.done ?? 200 })
      return new Response('{}', { status: 200 })
    },
    async put(url: string, blob: Blob, headers: Record<string, string>, signal: AbortSignal) {
      calls.push(`PUT ${url} ${blob.size} ${headers['Content-Type']}`)
      if (o.put === 'throw') throw new Error('network')
      if (o.put === 'hang') return new Promise<boolean>((_, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))))
      await new Promise(r => setTimeout(r, o.putMs ?? 0))
      calls.push('PUT done')
      return (o.put ?? 200) < 300
    },
    log() {},
  }
  return { deps, calls, bodies, released: () => released }
}

test('switch off (unset, empty, sound:0): nothing runs, no request at all', async () => {
  for (const spec of [undefined, '', 'sound:0', 'faces:100']) {
    const w = world()
    w.deps.spec = spec
    const run = startSoundFirst(file, KEY, { deps: w.deps })
    assert.equal(run, null)
    await new Promise(r => setTimeout(r, 5))
    assert.deepEqual(w.calls, [], String(spec))
  }
})

test('on: copy → sign → PUT the sound → sound-done, in that order; the video id comes back', async () => {
  const w = world()
  const run = startSoundFirst(file, KEY, { deps: w.deps, durationMs: 61234, title: 'talk' })!
  assert.ok(run)
  const r = await run.done
  assert.deepEqual(r, { videoId: 'v-early' })
  assert.deepEqual(w.calls, [
    'lock', 'probe', 'copy',
    'POST /api/ingest/sound-sign',
    `PUT https://r2.example/sound?sig ${m4a.size} audio/mp4`, 'PUT done',
    'POST /api/ingest/sound-done',
  ])
  assert.deepEqual(w.bodies['/api/ingest/sound-sign'], { storage_path: KEY, bytes: m4a.size })
  const done = w.bodies['/api/ingest/sound-done'] as Record<string, unknown>
  assert.equal(done.storage_path, KEY)
  assert.equal(done.bytes, m4a.size)
  assert.equal(done.duration_ms, 61234)
  assert.equal(done.title, 'talk')
  assert.equal((done.device_probe as DeviceProbe).version, 1)
  assert.equal(w.released(), 1)
})

test('network slowed: the sound is in before the first video part starts (headStart waits for it)', async () => {
  const w = world({ putMs: 60 })
  const run = startSoundFirst(file, KEY, { deps: w.deps })!
  await run.headStart()
  w.calls.push('part 1 starts')
  assert.ok(w.calls.indexOf('PUT done') >= 0 && w.calls.indexOf('PUT done') < w.calls.indexOf('part 1 starts'), w.calls.join(' | '))
  await run.done
})

test('a sound PUT that hangs never holds the video for longer than the head start', async () => {
  const w = world({ put: 'hang' })
  const run = startSoundFirst(file, KEY, { deps: w.deps, headStartMs: 30 })!
  const t = Date.now()
  await run.headStart()
  assert.ok(Date.now() - t < 500)
  run.cancel()
  assert.equal(await run.done, null)
})

for (const [name, o] of [
  ['the copy says no sound', { copy: { ok: false, reason: 'no-sound' } }],
  ['the copy says not supported (MKV…)', { copy: { ok: false, reason: 'not-supported' } }],
  ['the copy fails', { copy: { ok: false, reason: 'error' } }],
  ['the copy throws', { copy: 'throw' }],
  ['the device says no', { sound: false }],
  ['another tab has this file', { lock: false }],
] as const) {
  test(`${name}: no sound request, the video goes at once, nothing thrown`, async () => {
    const w = world(o as never)
    const run = startSoundFirst(file, KEY, { deps: w.deps })!
    await run.headStart()
    assert.equal(await run.done, null)
    assert.deepEqual(w.calls.filter(c => c.includes('/api/') || c.startsWith('PUT')), [])
  })
}

for (const [name, o] of [
  ['signing refused (409: switch off on the server)', { sign: 409 }],
  ['signing fails (500)', { sign: 500 }],
  ['the PUT is refused', { put: 403 }],
  ['the PUT\'s connection drops', { put: 'throw' }],
  ['sound-done fails', { done: 500 }],
] as const) {
  test(`${name}: swallowed — never throws, the video upload is unaffected`, async () => {
    const w = world(o as never)
    const run = startSoundFirst(file, KEY, { deps: w.deps })!
    await run.headStart()
    assert.equal(await run.done, null)
    assert.equal(w.released(), 1)
  })
}

test('Cancel: stops the sound, and a row sound-done made is deleted', async () => {
  const w = world()
  const run = startSoundFirst(file, KEY, { deps: w.deps })!
  await run.done
  run.cancel()
  await new Promise(r => setTimeout(r, 5))
  assert.ok(w.calls.includes('DELETE /api/videos/v-early'))
  const w2 = world({ put: 'hang' })
  const run2 = startSoundFirst(file, KEY, { deps: w2.deps })!
  await new Promise(r => setTimeout(r, 5))
  run2.cancel()
  assert.equal(await run2.done, null)
  assert.ok(!w2.calls.some(c => c.startsWith('DELETE')))
  assert.ok(!w2.calls.includes('POST /api/ingest/sound-done'))
})
