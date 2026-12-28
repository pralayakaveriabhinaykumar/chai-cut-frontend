/**
 * Sub-edit's reader on the device (Job 2), stage 2: a decoded frame as the server reader sees it.
 *
 * The server reader (backend src/python/subedit_reader/media.py) has FFmpeg scale each frame to the reading size
 * (at most 960 px on the long side) and turn it into BGR: `scale=w:h:flags=bilinear` with `-pix_fmt bgr24`.
 * H.264 decoding is the same number for number on every decoder, so the browser's WebCodecs frame (its I420
 * planes) is exactly what FFmpeg decodes; what's left to match is that scale and colour step, done here in code
 * the way FFmpeg's swscale does it rather than by the browser's own canvas (whose scaling and colour handling
 * differ and change between browsers):
 *  - each plane scaled on its own with swscale's "bilinear" filter: a triangle as wide as the scale step when
 *    shrinking (so every source pixel counts), plain two-tap bilinear when growing;
 *  - chroma kept at half the width (two pixels share it, as swscale's packed RGB output does without
 *    full_chroma_int) and scaled to the full height;
 *  - limited-range BT.709 (or BT.601 when the video says so) to full-range BGR.
 * Pure and synchronous (it runs inside the reader's Web Worker); the node tests compare it with FFmpeg's own
 * output on the test clips (lab stage 2).
 */

/** An I420 picture: full-size brightness and the two half-size colour planes, each with its row stride */
export interface Yuv420 {
  width: number
  height: number
  y: Uint8Array
  u: Uint8Array
  v: Uint8Array
  yStride: number
  uvStride: number
  /** Which matrix the video was made with (H.264's colour description); unknown counts as BT.709 */
  matrix?: 'bt709' | 'bt601' | 'bt2020'
}

/** One output position's taps: the first source index and the weights from there */
interface Taps {
  start: Int32Array
  weights: Float32Array
  size: number
}

/** The scale filter for one direction: src samples → dst samples, sample i's middle at (i + 0.5) steps.
 * `offset` moves the source grid (chroma sited on the left of its pixel pair: −0.25 of a chroma sample). */
export function filterTaps(src: number, dst: number, offset = 0): Taps {
  const scale = src / dst
  const half = Math.max(1, scale)
  const size = Math.ceil(half) * 2 + 1
  const start = new Int32Array(dst)
  const weights = new Float32Array(dst * size)
  for (let i = 0; i < dst; i++) {
    const centre = (i + 0.5) * scale - 0.5 - offset
    const first = Math.floor(centre - half) + 1
    start[i] = first
    let sum = 0
    for (let k = 0; k < size; k++) {
      const w = Math.max(0, 1 - Math.abs(first + k - centre) / half)
      weights[i * size + k] = w
      sum += w
    }
    for (let k = 0; k < size; k++) weights[i * size + k] /= sum || 1
  }
  return { start, weights, size }
}

/** The taps as the scaler runs them: each output's source indices (edges repeating the last sample) and
 * weights, zero weights left out, n per output (padded with weight 0) */
interface Packed { idx: Int32Array; w: Float32Array; n: number; identity: boolean }

const packedCache = new Map<string, Packed>()

function packed(src: number, dst: number, offset = 0): Packed {
  const key = `${src}:${dst}:${offset}`
  const hit = packedCache.get(key)
  if (hit) return hit
  const t = filterTaps(src, dst, offset)
  let n = 1
  for (let i = 0; i < dst; i++) {
    let c = 0
    for (let k = 0; k < t.size; k++) if (t.weights[i * t.size + k] !== 0) c++
    n = Math.max(n, c)
  }
  const idx = new Int32Array(dst * n), w = new Float32Array(dst * n)
  let identity = src === dst
  for (let i = 0; i < dst; i++) {
    let c = 0
    for (let k = 0; k < t.size; k++) {
      const wk = t.weights[i * t.size + k]
      if (wk === 0) continue
      idx[i * n + c] = Math.min(src - 1, Math.max(0, t.start[i] + k))
      w[i * n + c] = wk
      c++
    }
    if (identity && !(c === 1 && idx[i * n] === i)) identity = false
  }
  const p = { idx, w, n, identity }
  if (packedCache.size > 32) packedCache.clear()
  packedCache.set(key, p)
  return p
}

/** A plane scaled with the taps (edges repeat the last source sample), as floats: across first, then down
 * (swscale's order) */
function scalePlane(plane: Uint8Array, stride: number, sw: number, sh: number, dw: number, dh: number, xt: Packed, yt: Packed): Float32Array {
  const across = new Float32Array(dw * sh)
  const { idx: xi, w: xw, n: xn } = xt
  for (let r = 0; r < sh; r++) {
    const row = r * stride, o = r * dw
    if (xt.identity) {
      for (let i = 0; i < dw; i++) across[o + i] = plane[row + i]
      continue
    }
    for (let i = 0; i < dw; i++) {
      let acc = 0
      const b = i * xn
      for (let k = 0; k < xn; k++) acc += xw[b + k] * plane[row + xi[b + k]]
      across[o + i] = acc
    }
  }
  if (yt.identity) return across
  const out = new Float32Array(dw * dh)
  const { idx: yi, w: yw, n: yn } = yt
  for (let j = 0; j < dh; j++) {
    const o = j * dw, b = j * yn
    for (let k = 0; k < yn; k++) {
      const wk = yw[b + k]
      if (wk === 0) continue
      const src = yi[b + k] * dw
      for (let i = 0; i < dw; i++) out[o + i] += wk * across[src + i]
    }
  }
  return out
}

/** Limited-range YUV → RGB factors: [r from v, g from u, g from v, b from u] */
const MATRIX = {
  bt709: [1.5748, -0.187324, -0.468124, 1.8556],
  bt601: [1.402, -0.344136, -0.714136, 1.772],
  bt2020: [1.4746, -0.164553, -0.571353, 1.8814],
} as const

const clamp8 = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v))

/** The frame at the reading size as BGR bytes (dw × dh × 3), as the server's FFmpeg makes it */
export interface BgrOptions {
  /** Each pixel its own colour, interpolated (swscale's full_chroma_int) instead of pairs sharing one */
  fullChroma?: boolean
  /** Where chroma sits across its pair, in chroma samples (H.264's usual "left" siting: −0.25) */
  chromaOffset?: number
  /** Chroma rows not interpolated: each serves two picture rows (swscale's unscaled converter) */
  chromaRowsShared?: boolean
}

export function toBgr(f: Yuv420, dw: number, dh: number, opts: BgrOptions = {}): Uint8Array {
  const cw = (f.width + 1) >> 1, ch = (f.height + 1) >> 1
  const full = !!opts.fullChroma
  const dcw = full ? dw : (dw + 1) >> 1
  const Y = scalePlane(f.y, f.yStride, f.width, f.height, dw, dh, packed(f.width, dw), packed(f.height, dh))
  // Chroma: scaled to the full height, and to half or the whole width
  // (swscale converts a picture it does not resize with its unscaled converter: each chroma row serves two rows)
  const shared = opts.chromaRowsShared ?? (dw === f.width && dh === f.height)
  const dch = shared ? (dh + 1) >> 1 : dh
  const cx = packed(cw, dcw, opts.chromaOffset ?? 0), cy = packed(ch, dch)
  const U = scalePlane(f.u, f.uvStride, cw, ch, dcw, dch, cx, cy)
  const V = scalePlane(f.v, f.uvStride, cw, ch, dcw, dch, cx, cy)
  const [rv, gu, gv, bu] = MATRIX[f.matrix ?? 'bt709']
  const out = new Uint8Array(dw * dh * 3)
  const ys = 255 / 219, cs = 255 / 224
  for (let j = 0; j < dh; j++) {
    for (let i = 0; i < dw; i++) {
      const y = (Y[j * dw + i] - 16) * ys
      const c = (shared ? j >> 1 : j) * dcw + (full ? i : i >> 1)
      const u = (U[c] - 128) * cs, v = (V[c] - 128) * cs
      const o = (j * dw + i) * 3
      out[o] = clamp8(y + bu * u)
      out[o + 1] = clamp8(y + gu * u + gv * v)
      out[o + 2] = clamp8(y + rv * v)
    }
  }
  return out
}

/** The reading size (media.py render_size): at most `longest` px on the long side, both even */
export function renderSize(w: number, h: number, longest = 960): [number, number] {
  const scale = Math.min(1, longest / Math.max(w, h))
  return [pyRound(w * scale / 2) * 2, pyRound(h * scale / 2) * 2]
}

/** Python's round(): halves to even */
export function pyRound(x: number): number {
  const f = Math.floor(x)
  const d = x - f
  if (d > 0.5) return f + 1
  if (d < 0.5) return f
  return f % 2 === 0 ? f : f + 1
}

/** The frame's brightness at the lips reader's size, full range (talk.py gray_frames: FFmpeg
 * `scale=w:h:flags=bilinear:out_range=full,format=gray`). FFmpeg 9 makes it from a video that carries its colour
 * description (the editing copy does) by way of full-range RGB, then BT.601's weights (measured 2026-12-28: plain Y
 * stretched to full range is off by up to 63 levels on strong colours; this is within a few), so colour moves it:
 * the same here, from the BGR picture toBgr makes. */
export function toGrayFull(f: Yuv420, dw: number, dh: number): Uint8Array {
  const bgr = toBgr(f, dw, dh)
  const out = new Uint8Array(dw * dh)
  for (let i = 0, j = 0; i < out.length; i++, j += 3) out[i] = Math.round(0.114 * bgr[j] + 0.587 * bgr[j + 1] + 0.299 * bgr[j + 2])
  return out
}
