/**
 * Sub-edit's reader on the device, stage 2: HDR video (iPhones film HLG) turned into ordinary video before it is
 * read, as the server reader does (media.py HLG_TO_SDR: FFmpeg's zscale, transferin=arib-std-b67, bt2020 → bt709,
 * npl=100). Without it the picture reads 2–2.5× too dark and faces in dim scenes go missing (2026-12-28).
 *
 * At the frame's own size, before scaling (the order of the server's filter chain), as zimg (zscale) does it,
 * measured through FFmpeg 9 on a grey ramp and 40 colour patches (2026-12-28: every patch exact): each pixel's
 * colour as BT.2020 RGB, HLG's curve undone, HLG's system gamma 1.2 on each channel by itself, × 10 (HLG's
 * 1000-nit peak over npl=100), BT.2020 → BT.709 primaries, each channel kept within 0–2, then zimg's "bt709"
 * transfer, which is the display's curve (BT.1886, power 1/2.4), not the camera's; back to BT.709 YUV, NOT cut
 * at 235 (bright parts reach 255), chroma brought to full size and back as zimg sites it. The node tests compare the result, once scaled by picture.ts, with FFmpeg's own on the HDR
 * test clips (lab stage 2).
 */
import type { Yuv420 } from './picture'

const A = 0.17883277, B = 0.28466892, C = 0.55991073

/** HLG's curve undone: the scene's linear light (0–1) from the signal (0–1) */
export function hlgToLinear(e: number): number {
  if (e <= 0) return 0
  return e <= 0.5 ? (e * e) / 3 : (Math.exp((e - C) / A) + B) / 12
}

/** zimg's "bt709" transfer out: the display's curve undone (BT.1886, power 1/2.4), not cut at 1 */
export function displayCurve(l: number): number {
  return l <= 0 ? 0 : Math.pow(l, 1 / 2.4)
}

/** BT.2020 → BT.709 primaries, in linear light */
const P = [
  [1.6604910021, -0.5876411388, -0.0728498633],
  [-0.1245504745, 1.1328998971, -0.0083494226],
  [-0.0181507634, -0.1005788980, 1.1187296614],
]

/** zimg keeps each display-light channel within 0 – this (fitted: every test patch exact) */
const CAP = 2

export interface HdrOptions {
  /** HLG's system gamma, on each channel (1.2 at 1000 nits) */
  gamma?: number
  /** Linear light × this before the display curve (HLG's 1000-nit peak over npl=100) */
  gain?: number
}

/** A chroma plane brought to the full size: bilinear, sited left across (sample k at pixel 2k) and centred
 * between its two rows down (zimg's default 4:2:0 siting) */
function upChroma(p: Uint8Array, stride: number, cw: number, ch: number, W: number, H: number): Float32Array {
  const out = new Float32Array(W * H)
  for (let j = 0; j < H; j++) {
    const fy = Math.min(ch - 1, Math.max(0, (j - 0.5) / 2))
    const y0 = Math.floor(fy), y1 = Math.min(ch - 1, y0 + 1), wy = fy - y0
    for (let i = 0; i < W; i++) {
      const fx = Math.min(cw - 1, i / 2)
      const x0 = Math.floor(fx), x1 = Math.min(cw - 1, x0 + 1), wx = fx - x0
      const a = p[y0 * stride + x0] * (1 - wx) + p[y0 * stride + x1] * wx
      const b = p[y1 * stride + x0] * (1 - wx) + p[y1 * stride + x1] * wx
      out[j * W + i] = (a * (1 - wy) + b * wy - 128) / 224
    }
  }
  return out
}

/** A full-size chroma plane back to half size: [1 2 1]/4 across round pixel 2k (sited left), [1 3 3 1]/8 down
 * round the gap between rows 2k and 2k + 1 (a two-to-one bilinear shrink with that siting) */
function downChroma(p: Float32Array, W: number, H: number, cw: number, ch: number): Uint8Array {
  const at = (x: number, y: number) => p[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))]
  const out = new Uint8Array(cw * ch)
  for (let k = 0; k < ch; k++) {
    for (let l = 0; l < cw; l++) {
      const x = 2 * l, y = 2 * k
      let acc = 0
      const rows = [y - 1, y, y + 1, y + 2], rw = [1, 3, 3, 1]
      for (let r = 0; r < 4; r++) acc += rw[r] * (at(x - 1, rows[r]) + 2 * at(x, rows[r]) + at(x + 1, rows[r]))
      out[k * cw + l] = Math.max(0, Math.min(255, Math.round(128 + 224 * acc / 32)))
    }
  }
  return out
}

/** A smooth function of one number, tabulated over [lo, hi] and read back by straight-line interpolation (the
 * per-pixel powers and exponentials were 1.4 s a frame; within 1e-5 of the exact value, far under a level) */
function table(fn: (x: number) => number, lo: number, hi: number, n = 16384): (x: number) => number {
  const t = new Float64Array(n + 1)
  for (let i = 0; i <= n; i++) t[i] = fn(lo + ((hi - lo) * i) / n)
  const k = n / (hi - lo)
  return (x: number) => {
    if (x <= lo) return fn(x)
    if (x >= hi) return fn(x)
    const f = (x - lo) * k, i = Math.floor(f), w = f - i
    return t[i] + (t[i + 1] - t[i]) * w
  }
}
const tables = new Map<string, { light: (x: number) => number; curve: (x: number) => number }>()

/** An HLG BT.2020 frame (8-bit limited range, as the editing copy stores it) as a BT.709 SDR frame */
export function hlgToSdr(f: Yuv420, opts: HdrOptions = {}): Yuv420 {
  const gamma = opts.gamma ?? 1.2
  const gain = opts.gain ?? 10
  const W = f.width, H = f.height
  const key = `${gamma}:${gain}`
  if (!tables.has(key)) tables.set(key, { light: table(e => gain * Math.pow(hlgToLinear(e), gamma), -1, 2), curve: table(displayCurve, 0, CAP) })
  const { light, curve } = tables.get(key)!
  const cw = (W + 1) >> 1, ch = (H + 1) >> 1
  const y = new Uint8Array(W * H)
  const Cbs = upChroma(f.u, f.uvStride, cw, ch, W, H), Crs = upChroma(f.v, f.uvStride, cw, ch, W, H)
  const Cb7 = new Float32Array(W * H), Cr7 = new Float32Array(W * H)
  // BT.2020 non-constant luminance (limited range) → R'G'B'
  const kr = 0.2627, kb = 0.0593, kg = 1 - kr - kb
  const rv = 2 * (1 - kr), bu = 2 * (1 - kb), gu = -(2 * (1 - kb) * kb) / kg, gv = -(2 * (1 - kr) * kr) / kg
  // BT.709 out
  const kr7 = 0.2126, kb7 = 0.0722, kg7 = 1 - kr7 - kb7
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const Yp = (f.y[j * f.yStride + i] - 16) / 219
      const Cb = Cbs[j * W + i], Cr = Crs[j * W + i]
      const R1 = Yp + rv * Cr, G1 = Yp + gu * Cb + gv * Cr, B1 = Yp + bu * Cb
      const R = light(R1), G = light(G1), Bl = light(B1)
      const r = curve(Math.min(CAP, P[0][0] * R + P[0][1] * G + P[0][2] * Bl))
      const g = curve(Math.min(CAP, P[1][0] * R + P[1][1] * G + P[1][2] * Bl))
      const b = curve(Math.min(CAP, P[2][0] * R + P[2][1] * G + P[2][2] * Bl))
      const Y7 = kr7 * r + kg7 * g + kb7 * b
      y[j * W + i] = Math.max(0, Math.min(255, Math.round(16 + 219 * Y7)))
      Cb7[j * W + i] = (b - Y7) / (2 * (1 - kb7))
      Cr7[j * W + i] = (r - Y7) / (2 * (1 - kr7))
    }
  }
  return { width: W, height: H, y, u: downChroma(Cb7, W, H, cw, ch), v: downChroma(Cr7, W, H, cw, ch), yStride: W, uvStride: cw, matrix: 'bt709' }
}
