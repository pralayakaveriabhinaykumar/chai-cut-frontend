import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scaledSize, viewsOf, nms, mergeViews, FrameSampler, FacesCollector, coversVideo, facesOfFrame, iou, type FaceDetectorLike } from './faces'
import { checkDeviceResult } from './validate'

test('frames are read 640 wide (never scaled up), even height, as the worker reads them', () => {
  assert.deepEqual(scaledSize(1920, 1080), { w: 640, h: 360 })
  assert.deepEqual(scaledSize(3840, 2160), { w: 640, h: 360 })
  assert.deepEqual(scaledSize(1080, 1920), { w: 640, h: 1138 })
  assert.deepEqual(scaledSize(480, 270), { w: 480, h: 270 })
})

test('a wide frame is read whole and in overlapping squares (face_detect.py), a tall one whole only', () => {
  // 640×360: ceil(640/360)+1 = 3 squares at 0, 140, 280
  assert.deepEqual(viewsOf(640, 360), [{ x0: 0, w: 640, h: 360 }, { x0: 0, w: 360, h: 360 }, { x0: 140, w: 360, h: 360 }, { x0: 280, w: 360, h: 360 }])
  assert.deepEqual(viewsOf(360, 640), [{ x0: 0, w: 360, h: 640 }])
  assert.equal(viewsOf(400, 360).length, 1)
})

test('the same face seen whole and in a square is kept once (the surer one)', () => {
  const a = { x: 0.4, y: 0.2, w: 0.2, h: 0.3, score: 0.8 }
  const b = { x: 0.41, y: 0.21, w: 0.2, h: 0.3, score: 0.95 }
  const c = { x: 0.05, y: 0.2, w: 0.1, h: 0.2, score: 0.7 }
  assert.ok(iou(a, b) > 0.3)
  assert.deepEqual(nms([a, b, c]), [b, c])
})

test('view detections are moved into the frame, clipped to it, unsure ones left out', () => {
  const w = 640, h = 360
  const boxes = mergeViews([
    { view: { x0: 0, w, h }, detections: [{ originX: 300, originY: 60, width: 80, height: 100, score: 0.9 }] },
    // the same face in the square starting at 140 (300 - 140 = 160): merged
    { view: { x0: 140, w: 360, h: 360 }, detections: [{ originX: 160, originY: 62, width: 80, height: 98, score: 0.85 }] },
    // a face hanging off the right edge of the last square: clipped to the frame
    { view: { x0: 280, w: 360, h: 360 }, detections: [{ originX: 330, originY: -10, width: 60, height: 80, score: 0.7 }, { originX: 10, originY: 10, width: 20, height: 20, score: 0.3 }] },
  ], w, h)
  assert.equal(boxes.length, 2)
  assert.deepEqual(boxes[0], { x: 0.4688, y: 0.1667, w: 0.125, h: 0.2778, score: 0.9 })
  const edge = boxes[1]
  assert.equal(edge.x, 0.9531)
  assert.equal(edge.y, 0)
  assert.ok(edge.x + edge.w <= 1 + 1e-9)
})

test('frames are picked 4 a second from any frame rate, by their own times', () => {
  const s = new FrameSampler()
  // 30 fps, 1 s: 0, 266.7, 500, 766.7 (the first at or after each quarter)
  const picked = Array.from({ length: 30 }, (_, i) => (i * 1000) / 30).filter(t => s.take(t)).map(Math.round)
  assert.deepEqual(picked, [0, 267, 500, 767])
  // variable frame rate: a hole of 2 s picks the next frame once, then carries on
  const v = new FrameSampler()
  assert.deepEqual([0, 100, 2100, 2200, 2350, 2400].filter(t => v.take(t)), [0, 2100, 2350])
})

test('faces are collected in time order and the result passes the endpoint check', () => {
  const c = new FacesCollector()
  const s = new FrameSampler()
  for (let t = 0; t <= 10_000; t += 1000 / 30) if (s.take(t)) c.add(t, t < 5000 ? [{ x: 0.4, y: 0.2, w: 0.2, h: 0.3, score: 0.9 }] : [])
  c.add(5000, []) // (a repeat time is ignored)
  const r = c.result()
  assert.equal(r.fps, 4)
  assert.equal(r.frames.length, 40)
  assert.ok(coversVideo(r.frames, 10_000))
  const checked = checkDeviceResult({ task: 'faces', version: 1, data: r }, 10_000, '11111111-2222-4333-8444-555555555555')
  assert.equal(checked.ok, true)
})

test('a reading that stopped halfway does not cover the video (thrown away, the server reads it)', () => {
  const frames = Array.from({ length: 20 }, (_, i) => ({ t_ms: i * 250 }))
  assert.equal(coversVideo(frames, 4900), true)
  assert.equal(coversVideo(frames, 60_000), false)
  assert.equal(coversVideo([{ t_ms: 0 }, { t_ms: 3000 }], 3000), false)
  assert.equal(coversVideo([], 1000), false)
})

test('facesOfFrame runs the detector on the whole frame and each square of a wide frame', () => {
  const sizes: string[] = []
  const detector: FaceDetectorLike = {
    detect(img) {
      sizes.push(`${img.width}x${img.height}`)
      return { detections: img.width === 640 ? [{ categories: [{ score: 0.9 }], boundingBox: { originX: 300, originY: 60, width: 80, height: 100 } }] : [] }
    },
  }
  const ctx = { drawImage() {} }
  const fake = () => ({ width: 0, height: 0, getContext: () => ctx }) as unknown as OffscreenCanvas
  const boxes = facesOfFrame(detector, { displayWidth: 1920, displayHeight: 1080 } as unknown as CanvasImageSource & { displayWidth: number; displayHeight: number }, fake(), fake())
  assert.deepEqual(sizes, ['640x360', '360x360', '360x360', '360x360'])
  assert.equal(boxes.length, 1)
})
