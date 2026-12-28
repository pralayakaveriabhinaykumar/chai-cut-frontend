/**
 * Spec 015 stage 4 (T061): faces for framing, found on the device while the upload runs.
 *
 * The same reading as the worker's (worker src/python/face_detect.py, the MediaPipe part): frames 4 a
 * second, 640 px wide; BlazeFace (short range, the same model file) over the whole frame plus
 * overlapping squares across a wide frame; the same face found twice kept once (NMS 0.3); faces under
 * 0.5 left out. Boxes are 0–1 of the frame, times ms from the file's own timestamps (variable frame
 * rate safe). The worker converts these to its own 4-a-second frames (worker src/lib/deviceResults.ts).
 *
 * Pure parts (unit-tested) first; the MediaPipe wrapper at the end runs only in a browser worker.
 */
import type { FacesData } from './types'

/** Frames read a second, and their width (worker: ai_edit.ts DETECT_FPS, extractFrames scale=640) */
export const FACES_FPS = 4
export const FACES_FRAME_W = 640
/** face_detect.py MIN_SCORE, _nms iou */
export const MIN_SCORE = 0.5
export const NMS_IOU = 0.3
/** Faces kept per frame (the endpoint takes at most 10) */
export const MAX_FACES = 10
/** Result format version (a newer one replaces an older one on the server) */
export const FACES_VERSION = 1

export interface Box { x: number; y: number; w: number; h: number; score: number }
/** A square (or the whole frame) the detector is run on: left edge and size in px of the scaled frame */
export interface View { x0: number; w: number; h: number }
/** One detection in a view's own pixels (MediaPipe's boundingBox + its first category's score) */
export interface ViewDetection { originX: number; originY: number; width: number; height: number; score: number }

/** The size frames are scaled to before reading: FACES_FRAME_W wide (never up), even height */
export function scaledSize(width: number, height: number): { w: number; h: number } {
  if (width <= FACES_FRAME_W) return { w: width, h: height }
  const h = Math.max(2, Math.round((height * FACES_FRAME_W) / width / 2) * 2)
  return { w: FACES_FRAME_W, h }
}

/** The whole frame, then (a frame wider than 1.2× its height) ceil(w/h)+1 overlapping squares across it */
export function viewsOf(w: number, h: number): View[] {
  const views: View[] = [{ x0: 0, w, h }]
  if (w > h * 1.2) {
    const n = Math.ceil(w / h) + 1
    for (let i = 0; i < n; i++) views.push({ x0: Math.round((i * (w - h)) / (n - 1)), w: h, h })
  }
  return views
}

export function iou(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = ix * iy
  const union = a.w * a.h + b.w * b.h - inter
  return union > 0 ? inter / union : 0
}

/** The same face found in the whole frame and in a square: the most confident one kept */
export function nms(boxes: Box[], limit = NMS_IOU): Box[] {
  const kept: Box[] = []
  for (const b of [...boxes].sort((p, q) => q.score - p.score)) if (kept.every(k => iou(b, k) <= limit)) kept.push(b)
  return kept
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4

/**
 * The detections of every view of one frame → that frame's faces: moved into the frame's pixels,
 * clipped to it, as 0–1 of the frame, duplicates merged, unsure ones dropped, at most MAX_FACES.
 */
export function mergeViews(found: Array<{ view: View; detections: ViewDetection[] }>, w: number, h: number): Box[] {
  const boxes: Box[] = []
  for (const { view, detections } of found) {
    for (const d of detections) {
      if (![d.originX, d.originY, d.width, d.height, d.score].every(Number.isFinite)) continue
      const x = Math.max(0, d.originX) + view.x0
      const y = Math.max(0, d.originY)
      const bw = Math.min(d.width, w - x)
      const bh = Math.min(d.height, h - y)
      if (bw <= 0 || bh <= 0) continue
      boxes.push({ x: x / w, y: y / h, w: bw / w, h: bh / h, score: Math.max(0, Math.min(1, d.score)) })
    }
  }
  return nms(boxes)
    .filter(b => b.score >= MIN_SCORE)
    .slice(0, MAX_FACES)
    .map(b => ({ x: r4(b.x), y: r4(b.y), w: r4(Math.min(b.w, 1 - r4(b.x))), h: r4(Math.min(b.h, 1 - r4(b.y))), score: Math.round(b.score * 1000) / 1000 }))
}

/**
 * Picks frames for the face reading from decoded frames at any rate: one per 1/FACES_FPS s, the first
 * frame at or after each step (as FFmpeg's fps filter would take it). Times are the frames' own.
 */
export class FrameSampler {
  private next = 0
  constructor(private stepMs = 1000 / FACES_FPS) {}
  /** True when the frame at t_ms should be read */
  take(tMs: number): boolean {
    if (!Number.isFinite(tMs) || tMs < 0 || tMs + 0.5 < this.next) return false
    // (a long gap: the next step after this frame, not every step missed)
    this.next = (Math.floor((tMs + 0.5) / this.stepMs) + 1) * this.stepMs
    return true
  }
}

/** Collects the frames' faces into the result (one small object per frame: memory grows ~100 B a frame) */
export class FacesCollector {
  private frames: FacesData['frames'] = []
  private last = -1
  add(tMs: number, boxes: Box[]): void {
    const t = Math.round(tMs)
    if (t <= this.last) return
    this.last = t
    this.frames.push({ t_ms: t, boxes })
  }
  get count(): number { return this.frames.length }
  /** The last frame's time (−1 when none) */
  get lastMs(): number { return this.last }
  result(): FacesData { return { fps: FACES_FPS, frames: this.frames } }
}

/**
 * The faces are worth sending only when they cover the video: frames from its start to its end with no
 * hole longer than `maxGapMs` (a decode that stopped halfway is thrown away: the server reads it).
 */
export function coversVideo(frames: ReadonlyArray<{ t_ms: number }>, durationMs: number, maxGapMs = 1000): boolean {
  if (!frames.length || durationMs <= 0) return false
  if (frames[0].t_ms > maxGapMs) return false
  if (durationMs - frames[frames.length - 1].t_ms > maxGapMs) return false
  for (let i = 1; i < frames.length; i++) if (frames[i].t_ms - frames[i - 1].t_ms > maxGapMs) return false
  return true
}

// ── The browser part (a worker: framing.worker.ts) ─────────────────────────────

/** What the MediaPipe face detector gives for one image (FaceDetector.detect) */
export interface FaceDetectorLike {
  detect(image: ImageBitmap | OffscreenCanvas): { detections: Array<{ categories: Array<{ score: number }>; boundingBox?: { originX: number; originY: number; width: number; height: number } }> }
}

const asViewDetections = (r: ReturnType<FaceDetectorLike['detect']>): ViewDetection[] =>
  r.detections.flatMap(d => (d.boundingBox ? [{ ...d.boundingBox, score: d.categories[0]?.score ?? 0 }] : []))

/**
 * One frame's faces: the frame drawn 640 wide onto `canvas`, the detector run on the whole of it and
 * on each square (cut out onto `square`).
 */
export function facesOfFrame(detector: FaceDetectorLike, frame: CanvasImageSource & { displayWidth?: number; displayHeight?: number; width?: number; height?: number },
  canvas: OffscreenCanvas, square: OffscreenCanvas): Box[] {
  const fw = Number(frame.displayWidth ?? frame.width), fh = Number(frame.displayHeight ?? frame.height)
  const { w, h } = scaledSize(fw, fh)
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(frame, 0, 0, w, h)
  const found: Array<{ view: View; detections: ViewDetection[] }> = []
  for (const view of viewsOf(w, h)) {
    if (view.w === w) { found.push({ view, detections: asViewDetections(detector.detect(canvas)) }); continue }
    if (square.width !== view.w || square.height !== view.h) { square.width = view.w; square.height = view.h }
    square.getContext('2d')!.drawImage(canvas, view.x0, 0, view.w, view.h, 0, 0, view.w, view.h)
    found.push({ view, detections: asViewDetections(detector.detect(square)) })
  }
  return mergeViews(found, w, h)
}
