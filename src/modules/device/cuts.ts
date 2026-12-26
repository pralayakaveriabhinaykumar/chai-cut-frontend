/**
 * Spec 015 stage 4 (T061): camera cuts, found on the device while the upload runs.
 *
 * Every decoded frame (the decoder decodes them all anyway) is drawn tiny (CUTS_W × CUTS_H) and its
 * colour histogram compared with the last frame's. Like FFmpeg's scene detector the worker uses
 * (ai_edit.ts detectCuts: scdet), a frame is a cut when it differs a lot from the last one AND that
 * difference jumped from the one before (min(d, |d − d_prev|)), so steady motion or a fade isn't a cut.
 * The cut's time is the first frame of the new shot, ms from the file's own timestamps. State is two
 * histograms: memory stays flat on a 2-hour file.
 */
import type { CutsData } from './types'

/** The tiny copy each frame is drawn to */
export const CUTS_W = 64
export const CUTS_H = 36
/** Bins per colour channel (joint RGB histogram of BINS³) */
const BINS = 8
/** A cut: score ≥ this (0–1, half the L1 distance between two normalised histograms) */
export const CUT_SCORE = 0.3
/** Result format version */
export const CUTS_VERSION = 1

/**
 * Joint RGB histogram of an RGBA picture, summing to 1. Soft bins: each pixel is shared between the
 * two nearest bins of each channel (trilinear), so a flat colour drifting across a bin edge is a small
 * change, not a jump.
 */
export function colourHistogram(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const h = new Float32Array(BINS * BINS * BINS)
  const width = 256 / BINS
  const n = Math.floor(rgba.length / 4)
  const lo = [0, 0, 0], wt = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const o = i * 4
    for (let c = 0; c < 3; c++) {
      // (bin centres at width/2, 3·width/2, …; outside the end centres all goes to the end bin)
      const f = Math.min(BINS - 1, Math.max(0, rgba[o + c] / width - 0.5))
      const b = Math.min(BINS - 2, Math.floor(f))
      lo[c] = b
      wt[c] = f - b
    }
    for (let k = 0; k < 8; k++) {
      const r = lo[0] + (k & 1), g = lo[1] + ((k >> 1) & 1), b = lo[2] + ((k >> 2) & 1)
      const w = (k & 1 ? wt[0] : 1 - wt[0]) * ((k >> 1) & 1 ? wt[1] : 1 - wt[1]) * ((k >> 2) & 1 ? wt[2] : 1 - wt[2])
      if (w) h[(r * BINS + g) * BINS + b] += w
    }
  }
  if (n) for (let i = 0; i < h.length; i++) h[i] /= n
  return h
}

/** 0 (the same colours) … 1 (no colour in common) */
export function histogramDistance(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i])
  return Math.min(1, Math.round((s / 2) * 1e6) / 1e6)
}

export class CutDetector {
  private prev: Float32Array | null = null
  private prevD = 0
  private cuts: number[] = []
  private lastT = -1
  constructor(private threshold = CUT_SCORE) {}
  /** The next decoded frame (in time order) */
  push(tMs: number, hist: Float32Array): void {
    const t = Math.round(tMs)
    if (t <= this.lastT) return
    this.lastT = t
    if (this.prev) {
      const d = histogramDistance(this.prev, hist)
      const score = Math.min(d, Math.abs(d - this.prevD))
      if (score >= this.threshold && t > 0) this.cuts.push(t)
      this.prevD = d
    }
    this.prev = hist
  }
  result(): CutsData { return { cuts_ms: [...this.cuts] } }
}

// ── The browser part (a worker: framing.worker.ts) ─────────────────────────────

/** A frame's histogram: drawn onto the tiny canvas and read back */
export function histogramOfFrame(frame: CanvasImageSource, tiny: OffscreenCanvas): Float32Array {
  if (tiny.width !== CUTS_W || tiny.height !== CUTS_H) { tiny.width = CUTS_W; tiny.height = CUTS_H }
  const ctx = tiny.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
  ctx.drawImage(frame, 0, 0, CUTS_W, CUTS_H)
  return colourHistogram(ctx.getImageData(0, 0, CUTS_W, CUTS_H).data)
}
