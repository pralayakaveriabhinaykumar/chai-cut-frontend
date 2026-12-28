import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickThumbTimes, thumbKey, cutoutKey, ThumbsCollector, maskToAlpha, THUMB_W } from './thumbs'
import { checkDeviceResult } from './validate'

const VID = '11111111-2222-4333-8444-555555555555'

test('times are spread over the video, off its very start and end', () => {
  const t = pickThumbTimes(100_000, 5)
  assert.equal(t.length, 5)
  assert.ok(t[0] >= 5000 && t[t.length - 1] <= 95_000, String(t))
  for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1])
})

test('each time moves to a nearby moment with a face, and never sits on a camera cut', () => {
  const faces = { fps: 4, frames: Array.from({ length: 401 }, (_, i) => ({ t_ms: i * 250, boxes: i * 250 >= 30_000 && i * 250 < 32_000 ? [{ x: 0.4, y: 0.2, w: 0.2, h: 0.3, score: 0.9 }] : [] })) }
  // (one time at 50 s, no face within reach: kept)
  assert.deepEqual(pickThumbTimes(100_000, 1, faces, []), [50_000])
  // one time at 32 s, no face there; 31.75 s (the nearest with one) is taken
  assert.deepEqual(pickThumbTimes(64_000, 1, faces, []), [31_750])
  const cut = pickThumbTimes(64_000, 1, null, [32_100])
  assert.ok(Math.abs(cut[0] - 32_100) >= 500, String(cut))
})

test('keys are the video\'s own and pass the endpoint check', () => {
  const c = new ThumbsCollector(VID, THUMB_W, 568)
  c.add(1500, true)
  c.add(30_000, false)
  const data = c.result()
  assert.deepEqual(data.frames, [
    { t_ms: 1500, key: thumbKey(VID, 1500), cutout: cutoutKey(VID, 1500) },
    { t_ms: 30_000, key: thumbKey(VID, 30_000) },
  ])
  assert.equal(thumbKey(VID, 1500), `device/${VID}/thumbs/t-0000001500.jpg`)
  const checked = checkDeviceResult({ task: 'thumbs', version: 1, data }, 60_000, VID)
  assert.equal(checked.ok, true)
  assert.deepEqual((checked as { data: unknown }).data, data)
})

test('a cut-out key for another video is refused by the endpoint', () => {
  const data = { w: 320, h: 568, frames: [{ t_ms: 10, key: thumbKey(VID, 10), cutout: 'device/x/thumbs/t-1.png' }] }
  assert.equal(checkDeviceResult({ task: 'thumbs', version: 1, data }, 60_000, VID).ok, false)
})

test('the segmenter\'s confidence becomes a soft alpha edge (as the captions\' person mask)', () => {
  assert.deepEqual([...maskToAlpha(new Float32Array([0, 0.35, 0.5, 0.65, 1]))], [0, 0, 128, 255, 255])
})
