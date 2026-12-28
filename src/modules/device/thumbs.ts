/**
 * Spec 015 stage 4 (T064): thumbnail frames and person cut-outs on the device. Only the device side and
 * the result format: nothing on the server reads these yet, and the covers / thumbnail jobs are
 * unchanged (switching them over, and a signed upload for the frames, are the next step).
 *
 * Frames are taken at chosen times (spread over the video, moved to a nearby moment with a face, kept
 * off camera cuts), drawn THUMB_W wide as JPEG; a cut-out is the same frame as PNG with the person kept
 * (MediaPipe selfie segmenter, the same model and soft edge as the captions' person mask).
 */
import type { FacesData } from './types'

export const THUMB_W = 320
export const THUMBS_VERSION = 1
/** Frames chosen by default */
export const THUMB_COUNT = 12
/** A chosen time moves at most this far to find a face */
const FACE_REACH_MS = 1500
/** …and stays at least this far from a camera cut (a frame on a cut is often blended) */
const CUT_CLEAR_MS = 500
/** captions/personMask.ts: confidence → a soft edge */
const EDGE_LO = 0.35, EDGE_HI = 0.65

export interface ThumbsData {
  /** The frames' size, px */
  w: number
  h: number
  /** One frame per chosen time: key = device/<videoId>/thumbs/t-<ms>.jpg; cutout (optional) = the same name .png */
  frames: Array<{ t_ms: number; key: string; cutout?: string }>
}

const name = (tMs: number) => `t-${String(Math.round(tMs)).padStart(10, '0')}`
export const thumbKey = (videoId: string, tMs: number) => `device/${videoId}/thumbs/${name(tMs)}.jpg`
export const cutoutKey = (videoId: string, tMs: number) => `device/${videoId}/thumbs/${name(tMs)}.png`

/**
 * `count` times spread over the middle 90 % of the video. With faces (faces.ts result), each moves to the
 * nearest moment within FACE_REACH_MS that shows a face; each is kept CUT_CLEAR_MS off every cut.
 */
export function pickThumbTimes(durationMs: number, count = THUMB_COUNT, faces?: FacesData | null, cutsMs: number[] = []): number[] {
  if (durationMs <= 0 || count <= 0) return []
  const from = durationMs * 0.05, to = durationMs * 0.95
  const withFace = (faces?.frames ?? []).filter(f => f.boxes.length).map(f => f.t_ms)
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    let t = count === 1 ? durationMs / 2 : from + ((to - from) * i) / (count - 1)
    let near: number | null = null
    for (const f of withFace) if (Math.abs(f - t) <= FACE_REACH_MS && (near === null || Math.abs(f - t) < Math.abs(near - t))) near = f
    if (near !== null) t = near
    // (off a cut: to the side of it the time is on)
    for (const c of cutsMs) if (Math.abs(t - c) < CUT_CLEAR_MS) t = t < c ? c - CUT_CLEAR_MS : c + CUT_CLEAR_MS
    t = Math.round(Math.max(0, Math.min(durationMs, t)))
    if (!out.length || t > out[out.length - 1]) out.push(t)
  }
  return out
}

export class ThumbsCollector {
  private frames: ThumbsData['frames'] = []
  constructor(private videoId: string, private w: number, private h: number) {}
  add(tMs: number, withCutout: boolean): void {
    const t = Math.round(tMs)
    if (this.frames.length && t <= this.frames[this.frames.length - 1].t_ms) return
    this.frames.push({ t_ms: t, key: thumbKey(this.videoId, t), ...(withCutout ? { cutout: cutoutKey(this.videoId, t) } : {}) })
  }
  result(): ThumbsData { return { w: this.w, h: this.h, frames: [...this.frames] } }
}

/** The segmenter's person confidence (0–1 per pixel) → alpha 0–255 with a soft edge */
export function maskToAlpha(conf: Float32Array): Uint8ClampedArray {
  const a = new Uint8ClampedArray(conf.length)
  for (let i = 0; i < conf.length; i++) a[i] = Math.round(Math.min(1, Math.max(0, (conf[i] - EDGE_LO) / (EDGE_HI - EDGE_LO))) * 255)
  return a
}

// ── The browser part ───────────────────────────────────────────────────────────

/** What the MediaPipe image segmenter gives (ImageSegmenter.segment, confidence masks on) */
export interface SegmenterLike {
  segment(image: OffscreenCanvas): { confidenceMasks?: Array<{ getAsFloat32Array(): Float32Array }>; close(): void }
}

/** One frame as a JPEG, and (with a segmenter: models.ts-checked selfie_segmenter) its person cut-out as a PNG */
export async function grabThumb(frame: CanvasImageSource & { displayWidth?: number; displayHeight?: number; width?: number; height?: number },
  segmenter: SegmenterLike | null): Promise<{ w: number; h: number; jpeg: Blob; cutout: Blob | null }> {
  const fw = Number(frame.displayWidth ?? frame.width), fh = Number(frame.displayHeight ?? frame.height)
  const w = THUMB_W, h = Math.max(2, Math.round((fh * w) / fw))
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
  ctx.drawImage(frame, 0, 0, w, h)
  const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
  let cutout: Blob | null = null
  if (segmenter) {
    const res = segmenter.segment(canvas)
    try {
      const masks = res.confidenceMasks ?? []
      const conf = masks[masks.length - 1]?.getAsFloat32Array()
      if (conf && conf.length === w * h) {
        const img = ctx.getImageData(0, 0, w, h)
        const alpha = maskToAlpha(conf)
        for (let i = 0; i < alpha.length; i++) img.data[i * 4 + 3] = alpha[i]
        ctx.putImageData(img, 0, 0)
        cutout = await canvas.convertToBlob({ type: 'image/png' })
      }
    } finally {
      res.close()
    }
  }
  return { w, h, jpeg, cutout }
}
