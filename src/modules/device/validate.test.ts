import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkDeviceResult } from './validate'

const VID = '11111111-2222-4333-8444-555555555555'
const DUR = 60_000
const ok = (body: unknown, dur = DUR) => {
  const r = checkDeviceResult(body, dur, VID)
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  return r as Extract<typeof r, { ok: true }>
}
const refused = (body: unknown, re: RegExp, dur = DUR) => {
  const r = checkDeviceResult(body, dur, VID)
  assert.equal(r.ok, false)
  assert.match((r as { error: string }).error, re)
}
const faces = (frames: unknown[], fps = 4) => ({ task: 'faces', version: 1, data: { fps, frames } })
const box = { x: 0.4, y: 0.2, w: 0.2, h: 0.3, score: 0.9 }

test('faces inside the frame and the video are taken, only the known fields kept', () => {
  const r = ok(faces([{ t_ms: 0, boxes: [{ ...box, extra: 'x' }] }, { t_ms: 250, boxes: [] }]))
  assert.deepEqual(r.data, { fps: 4, frames: [{ t_ms: 0, boxes: [box] }, { t_ms: 250, boxes: [] }] })
})

test('boxes outside the frame are refused', () => {
  refused(faces([{ t_ms: 0, boxes: [{ ...box, x: 0.9 }] }]), /outside the frame/)
  refused(faces([{ t_ms: 0, boxes: [{ ...box, y: -0.2 }] }]), /outside the frame/)
  refused(faces([{ t_ms: 0, boxes: [{ ...box, w: 0 }] }]), /outside the frame/)
  refused(faces([{ t_ms: 0, boxes: [{ ...box, score: 2 }] }]), /score/)
  refused(faces([{ t_ms: 0, boxes: [{ x: 'a', y: 0, w: 1, h: 1, score: 1 }] }]), /needs x/)
})

test('times outside the video are refused', () => {
  refused(faces([{ t_ms: DUR + 1, boxes: [] }]), /outside the video/)
  refused(faces([{ t_ms: -5, boxes: [] }]), /outside the video/)
  refused(faces([{ t_ms: 1.5, boxes: [] }]), /outside the video/)
  refused({ task: 'cuts', version: 1, data: { cuts_ms: [1000, DUR + 10] } }, /outside the video/)
  refused({ task: 'silence', version: 1, data: { silences: [{ start_ms: 100, end_ms: DUR + 1 }] } }, /outside the video/)
})

test('counts must be sane for the video length', () => {
  const many = Array.from({ length: 4 * 60 + 10 }, (_, i) => ({ t_ms: i * 200, boxes: [] }))
  refused(faces(many.filter(f => f.t_ms <= DUR)), /too many frames/)
  refused(faces([{ t_ms: 0, boxes: Array.from({ length: 11 }, () => box) }]), /at most 10 boxes/)
  refused(faces([], 30), /fps/)
  refused({ task: 'cuts', version: 1, data: { cuts_ms: Array.from({ length: 300 }, (_, i) => 1 + i * 100) } }, /too many cuts/)
})

test('times must go up', () => {
  refused(faces([{ t_ms: 500, boxes: [] }, { t_ms: 500, boxes: [] }]), /go up/)
  refused({ task: 'cuts', version: 1, data: { cuts_ms: [2000, 1000] } }, /go up/)
  refused({ task: 'silence', version: 1, data: { silences: [{ start_ms: 1000, end_ms: 3000 }, { start_ms: 2000, end_ms: 4000 }] } }, /overlapping/)
  refused({ task: 'silence', version: 1, data: { silences: [{ start_ms: 1000, end_ms: 1000 }] } }, /end after/)
})

test('cuts and silences in range are taken', () => {
  assert.deepEqual(ok({ task: 'cuts', version: 2, data: { cuts_ms: [1200, 30_000] } }).data, { cuts_ms: [1200, 30_000] })
  assert.deepEqual(ok({ task: 'silence', version: 1, data: { silences: [{ start_ms: 0, end_ms: 900 }, { start_ms: 59_000, end_ms: 60_000 }] } }).data,
    { silences: [{ start_ms: 0, end_ms: 900 }, { start_ms: 59_000, end_ms: 60_000 }] })
})

test('unknown tasks, bad versions and the device-only tasks are refused', () => {
  refused({ task: 'sound', version: 1, data: {} }, /unknown task/)
  refused({ task: 'copy', version: 1, data: {} }, /unknown task/)
  refused({ task: 'faces', version: 0, data: { fps: 4, frames: [] } }, /version/)
  refused({ task: 'faces', version: 1.5, data: { fps: 4, frames: [] } }, /version/)
  refused(null, /object/)
  refused({ task: 'faces', version: 1, data: { fps: 4, frames: [] } }, /length is not known/, 0)
})

test('fingerprint: a SHA-256, the size, and a length matching the video', () => {
  const hash = 'a'.repeat(64)
  assert.deepEqual(ok({ task: 'fingerprint', version: 1, data: { hash, size: 1234, duration_ms: DUR - 400 } }).data, { hash, size: 1234, duration_ms: DUR - 400 })
  refused({ task: 'fingerprint', version: 1, data: { hash: 'xyz', size: 1, duration_ms: DUR } }, /hash/)
  refused({ task: 'fingerprint', version: 1, data: { hash, size: 0, duration_ms: DUR } }, /size/)
  refused({ task: 'fingerprint', version: 1, data: { hash, size: 10, duration_ms: DUR + 5000 } }, /duration_ms/)
})

test("thumbs: keys must be the video's own", () => {
  const key = `device/${VID}/thumbs/t-000250.jpg`
  assert.deepEqual(ok({ task: 'thumbs', version: 1, data: { w: 320, h: 568, frames: [{ t_ms: 250, key }] } }).data, { w: 320, h: 568, frames: [{ t_ms: 250, key }] })
  refused({ task: 'thumbs', version: 1, data: { w: 320, h: 568, frames: [{ t_ms: 250, key: 'device/other/thumbs/a.jpg' }] } }, /not this video/)
  refused({ task: 'thumbs', version: 1, data: { w: 320, h: 568, frames: [{ t_ms: 250, key: `device/${VID}/thumbs/../../x.jpg` }] } }, /not this video/)
})
