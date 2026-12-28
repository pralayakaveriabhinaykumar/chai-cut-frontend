import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FramingSession, framingTasksFor, sendDeviceResults, type FramingDeps } from './framing'
import { ModelMismatch } from './models'
import type { DeviceProbe, DeviceResult } from './types'

const VID = '11111111-2222-4333-8444-555555555555'
const box = { x: 0.4, y: 0.2, w: 0.2, h: 0.3, score: 0.9 }
const red = new Float32Array([1, 0]), blue = new Float32Array([0, 1])

/** Frames are numbers here: the "picture" is red before 5 s and blue after */
function deps(o: Partial<FramingDeps<number>> = {}): FramingDeps<number> & { facesRead: number[] } {
  const facesRead: number[] = []
  return {
    facesRead,
    loadFaces: async () => (t: number) => { facesRead.push(t); return [box] },
    histogramOf: (t: number) => (t < 5000 ? red : blue),
    ...o,
  }
}
const play = async (s: FramingSession<number>, durationMs: number, fps = 30) => {
  for (let i = 0; (i * 1000) / fps <= durationMs; i++) s.frame((i * 1000) / fps, (i * 1000) / fps)
}

test('a whole decode gives faces (4 a second) and cuts that cover the video', async () => {
  const d = deps()
  const s = await FramingSession.start({ videoId: VID, durationMs: 10_000, faces: true, cuts: true }, d)
  await play(s, 10_000)
  const out = s.finish()
  const faces = out.find(r => r.task === 'faces') as DeviceResult<{ fps: number; frames: unknown[] }>
  const cuts = out.find(r => r.task === 'cuts') as DeviceResult<{ cuts_ms: number[] }>
  assert.equal(faces.version, 1)
  assert.equal(faces.data.frames.length, 41)
  assert.equal(d.facesRead.length, 41)
  assert.deepEqual(cuts.data.cuts_ms, [5000])
})

test('a changed model file: faces are not found here (the server finds them), cuts still are', async () => {
  const d = deps({ loadFaces: async () => { throw new ModelMismatch('changed') } })
  const s = await FramingSession.start({ videoId: VID, durationMs: 10_000, faces: true, cuts: true }, d)
  assert.equal(s.off.faces, 'changed')
  await play(s, 10_000)
  assert.deepEqual(s.finish().map(r => r.task), ['cuts'])
})

test('a decode that stops halfway sends nothing (partial results are thrown away)', async () => {
  const s = await FramingSession.start({ videoId: VID, durationMs: 60_000, faces: true, cuts: true }, deps())
  await play(s, 20_000)
  assert.deepEqual(s.finish(), [])
})

test('the detector failing on a frame (out of memory) turns faces off for this video', async () => {
  let n = 0
  const d = deps({ loadFaces: async () => () => { if (++n === 3) throw new Error('out of memory'); return [box] } })
  const s = await FramingSession.start({ videoId: VID, durationMs: 4000, faces: true, cuts: true }, d)
  await play(s, 4000)
  assert.match(String(s.off.faces), /out of memory/)
  assert.deepEqual(s.finish().map(r => r.task), ['cuts'])
})

test('tasks off: nothing is read, nothing is sent', async () => {
  const d = deps()
  const s = await FramingSession.start({ videoId: VID, durationMs: 4000, faces: false, cuts: false }, d)
  await play(s, 4000)
  assert.deepEqual(s.finish(), [])
  assert.equal(d.facesRead.length, 0)
})

const probe = (tasks: Partial<DeviceProbe['tasks']> = {}): DeviceProbe => ({
  version: 1, browser: 'chrome', isPhone: false, webcodecs: true, hevcDecode: true, h264Encode: true, memoryGb: 8, cores: 8,
  saveData: false, batterySaver: false,
  tasks: { sound: true, faces: true, cuts: true, silence: true, thumbs: true, fingerprint: true, copy: true, ...tasks },
})

test('switch unset (today): no framing task runs on the device', () => {
  for (const spec of [undefined, '', 'faces:0,cuts:0', 'sound:100']) {
    assert.deepEqual(framingTasksFor(VID, probe(), spec), { faces: false, cuts: false, silence: false, thumbs: false, fingerprint: false })
  }
})

test('a task runs only where both the switch and the device allow it', () => {
  assert.deepEqual(framingTasksFor(VID, probe({ cuts: false }), 'faces:100,cuts:100,fingerprint:100'),
    { faces: true, cuts: false, silence: false, thumbs: false, fingerprint: true })
  assert.deepEqual(framingTasksFor(VID, null, 'faces:100'), { faces: false, cuts: false, silence: false, thumbs: false, fingerprint: false })
})

test('results are POSTed one by one; a refusal or a network error never throws', async () => {
  const sent: string[] = []
  const fetchFn = (async (url: string, init?: RequestInit) => {
    sent.push(`${url} ${JSON.parse(String(init?.body)).task}`)
    if (sent.length === 2) throw new Error('offline')
    return new Response('{}', { status: sent.length === 1 ? 200 : 409 })
  }) as typeof fetch
  const r = await sendDeviceResults(VID, [{ task: 'faces', version: 1, data: {} }, { task: 'cuts', version: 1, data: {} }, { task: 'silence', version: 1, data: {} }], fetchFn)
  assert.deepEqual(sent, [`/api/videos/${VID}/device-results faces`, `/api/videos/${VID}/device-results cuts`, `/api/videos/${VID}/device-results silence`])
  assert.deepEqual(r, { faces: 200, cuts: 0, silence: 409 })
})
