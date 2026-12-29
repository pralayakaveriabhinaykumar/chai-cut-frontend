import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, openAsBlob } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleEngineRequest } from './engineCore'
import { copySoundOffThread, type WorkerLike } from './engine'

// Spec 015 T011: the device engine's Web Worker (engine.worker.ts) and the page's side of it (engine.ts).
// The worker's handler runs under Node here; the page's side is tested with a fake Worker.
//   npx tsx --test src/modules/device/engine.test.ts

const FFMPEG = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()
let dir = ''
let mp4 = ''
before(() => {
  if (!FFMPEG) return
  dir = mkdtempSync(join(tmpdir(), 'engine-'))
  mp4 = join(dir, 'a.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', mp4])
})
after(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

test('the worker\'s handler copies the sound and answers with the request id', { skip: FFMPEG ? false : 'no ffmpeg' }, async () => {
  const r = await handleEngineRequest({ id: 7, task: 'sound', file: await openAsBlob(mp4) })
  assert.equal(r.id, 7)
  assert.equal(r.result.ok, true)
  if (r.result.ok) { assert.equal(r.result.blob.type, 'audio/mp4'); assert.ok(Math.abs(r.result.durationMs - 2000) < 50) }
})
test('the worker\'s handler: an unknown task or a missing file is an error, never a throw', async () => {
  assert.deepEqual(await handleEngineRequest({ id: 1, task: 'faces' as never, file: new Blob([]) }), { id: 1, result: { ok: false, reason: 'error' } })
  assert.deepEqual(await handleEngineRequest({ id: 2, task: 'sound', file: null as never }), { id: 2, result: { ok: false, reason: 'error' } })
  assert.deepEqual(await handleEngineRequest(null as never), { id: -1, result: { ok: false, reason: 'error' } })
})

/** A Worker stand-in: `answer` decides what it does with each message */
function fakeWorker(answer: (w: FakeWorker, msg: { id: number }) => void) {
  const made: FakeWorker[] = []
  const make = () => { const w = new FakeWorker(answer); made.push(w); return w as WorkerLike }
  return { make, made }
}
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  terminated = false
  posted: unknown[] = []
  constructor(private answer: (w: FakeWorker, msg: { id: number }) => void) {}
  postMessage(m: { id: number }) { this.posted.push(m); queueMicrotask(() => this.answer(this, m)) }
  terminate() { this.terminated = true }
}
const file = new Blob(['x'])

test('page side: the worker\'s answer comes back, and the worker is closed after', async () => {
  const blob = new Blob(['m4a'], { type: 'audio/mp4' })
  const f = fakeWorker((w, m) => w.onmessage?.({ data: { id: m.id, result: { ok: true, blob, durationMs: 1234 } } }))
  const r = await copySoundOffThread(file, { makeWorker: f.make })
  assert.deepEqual(r, { ok: true, blob, durationMs: 1234 })
  assert.equal(f.made.length, 1)
  assert.equal(f.made[0].terminated, true)
})
test('page side: a worker that never answers is stopped after the time limit → error', async () => {
  const f = fakeWorker(() => {})
  const r = await copySoundOffThread(file, { makeWorker: f.make, timeoutMs: 20 })
  assert.deepEqual(r, { ok: false, reason: 'error' })
  assert.equal(f.made[0].terminated, true)
})
test('page side: a worker that fails to load or crashes → error', async () => {
  const f = fakeWorker(w => w.onerror?.(new Error('boom')))
  assert.deepEqual(await copySoundOffThread(file, { makeWorker: f.make }), { ok: false, reason: 'error' })
  const g = await copySoundOffThread(file, { makeWorker: () => { throw new Error('no worker') } })
  assert.deepEqual(g, { ok: false, reason: 'error' })
})
test('page side: Cancel stops the worker at once', async () => {
  const c = new AbortController()
  const f = fakeWorker(() => c.abort())
  assert.deepEqual(await copySoundOffThread(file, { makeWorker: f.make, signal: c.signal }), { ok: false, reason: 'error' })
  assert.equal(f.made[0].terminated, true)
  const done = new AbortController(); done.abort()
  const g = fakeWorker(() => {})
  assert.deepEqual(await copySoundOffThread(file, { makeWorker: g.make, signal: done.signal }), { ok: false, reason: 'error' })
  assert.equal(g.made.length, 0)
})
test('page side: no Worker in this browser → not-supported (today\'s path)', async () => {
  assert.deepEqual(await copySoundOffThread(file, { makeWorker: null }), { ok: false, reason: 'not-supported' })
})
test('page side: an answer for another request is ignored', async () => {
  const blob = new Blob(['m4a'])
  const f = fakeWorker((w, m) => {
    w.onmessage?.({ data: { id: m.id + 100, result: { ok: false, reason: 'no-sound' } } })
    w.onmessage?.({ data: { id: m.id, result: { ok: true, blob, durationMs: 5 } } })
  })
  assert.deepEqual(await copySoundOffThread(file, { makeWorker: f.make }), { ok: true, blob, durationMs: 5 })
})
