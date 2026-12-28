/**
 * Sub-edit's reader on the device: OpenCV's cv2.resize for 8-bit pictures, as the server reader's crops use it
 * (landmarks.py's 256 × 256 face crop, talk.py's 112 × 112 mouth, bodies.py's letterbox, attention.py's input).
 *
 *   linear   output pixel i's middle at (i + 0.5)·scale − 0.5, two taps, edges clamped; weights and the result
 *            in OpenCV's fixed point (11-bit weights each way, rounded at the end)
 *   area     shrinking: each output pixel the average of the source area it covers (fractional edges counted
 *            by their share); growing falls back to linear, as OpenCV does
 *   lanczos4 eight taps of Lanczos (a = 4), weights normalised, rounded at the end
 * Any number of channels, interleaved. Checked against OpenCV in the lab (stage 4).
 */

export type Interp = 'linear' | 'area' | 'lanczos4'

interface Taps { idx: Int32Array; w: Float64Array; n: number }

function linearTaps(src: number, dst: number, fixed: boolean): Taps {
  const scale = src / dst
  const idx = new Int32Array(dst * 2), w = new Float64Array(dst * 2)
  for (let i = 0; i < dst; i++) {
    let f = (i + 0.5) * scale - 0.5
    let s = Math.floor(f)
    f -= s
    if (s < 0) { s = 0; f = 0 }
    if (s >= src - 1) { s = src - 1; f = 0 }
    idx[2 * i] = s
    idx[2 * i + 1] = Math.min(src - 1, s + 1)
    const a1 = fixed ? Math.round(f * 2048) : f * 2048
    w[2 * i] = 2048 - a1
    w[2 * i + 1] = a1
  }
  return { idx, w, n: 2 }
}

function areaTaps(src: number, dst: number): Taps {
  const scale = src / dst
  const lists: Array<Array<[number, number]>> = []
  let n = 1
  for (let i = 0; i < dst; i++) {
    const a = i * scale, b = a + scale
    const taps: Array<[number, number]> = []
    for (let k = Math.floor(a); k < Math.ceil(b - 1e-9) && k < src; k++) {
      const share = Math.min(b, k + 1) - Math.max(a, k)
      if (share > 1e-9) taps.push([k, share / scale])
    }
    lists.push(taps)
    n = Math.max(n, taps.length)
  }
  const idx = new Int32Array(dst * n), w = new Float64Array(dst * n)
  lists.forEach((taps, i) => taps.forEach(([k, s], j) => { idx[i * n + j] = k; w[i * n + j] = s }))
  return { idx, w, n }
}

function lanczosTaps(src: number, dst: number): Taps {
  const scale = src / dst, n = 8
  const idx = new Int32Array(dst * n), w = new Float64Array(dst * n)
  for (let i = 0; i < dst; i++) {
    const f0 = (i + 0.5) * scale - 0.5
    const s = Math.floor(f0), f = f0 - s
    let sum = 0
    for (let k = 0; k < n; k++) {
      const x = f + 3 - k                       // distance of tap s − 3 + k
      let v: number
      if (Math.abs(x) < 1e-9) v = 1
      else {
        const px = Math.PI * x
        v = (4 * Math.sin(px) * Math.sin(px / 4)) / (px * px)
      }
      idx[i * n + k] = Math.min(src - 1, Math.max(0, s - 3 + k))
      w[i * n + k] = v
      sum += v
    }
    for (let k = 0; k < n; k++) w[i * n + k] /= sum
  }
  return { idx, w, n }
}

/** cv2.resize(src, (dw, dh), interpolation) for an interleaved 8-bit picture of `ch` channels */
export function resize(src: Uint8Array, sw: number, sh: number, ch: number, dw: number, dh: number, interp: Interp): Uint8Array {
  if (interp === 'area' && (dw > sw || dh > sh)) interp = 'linear'
  if (sw === dw && sh === dh) return Uint8Array.from(src)
  const out = new Uint8Array(dw * dh * ch)
  if (interp === 'linear') {
    // OpenCV's fixed point: rows across into ints (× 2048), then down (× 2048), rounded off 22 bits
    const xt = linearTaps(sw, dw, true), yt = linearTaps(sh, dh, true)
    const across = new Int32Array(dw * sh * ch)
    for (let r = 0; r < sh; r++) for (let i = 0; i < dw; i++) for (let c = 0; c < ch; c++) {
      across[(r * dw + i) * ch + c] = src[(r * sw + xt.idx[2 * i]) * ch + c] * xt.w[2 * i] + src[(r * sw + xt.idx[2 * i + 1]) * ch + c] * xt.w[2 * i + 1]
    }
    for (let j = 0; j < dh; j++) {
      const y0 = yt.idx[2 * j], y1 = yt.idx[2 * j + 1], b0 = yt.w[2 * j], b1 = yt.w[2 * j + 1]
      for (let i = 0; i < dw * ch; i++) {
        // (OpenCV's vector path: each row dropped 4 bits, × its weight, 16 bits off, then the last 2 rounded)
        const v = ((b0 * (across[y0 * dw * ch + i] >> 4)) >> 16) + ((b1 * (across[y1 * dw * ch + i] >> 4)) >> 16)
        out[j * dw * ch + i] = Math.min(255, Math.max(0, (v + 2) >> 2))
      }
    }
    return out
  }
  const xt = interp === 'area' ? areaTaps(sw, dw) : lanczosTaps(sw, dw)
  const yt = interp === 'area' ? areaTaps(sh, dh) : lanczosTaps(sh, dh)
  const across = new Float64Array(dw * sh * ch)
  for (let r = 0; r < sh; r++) for (let i = 0; i < dw; i++) for (let c = 0; c < ch; c++) {
    let acc = 0
    for (let k = 0; k < xt.n; k++) { const wk = xt.w[i * xt.n + k]; if (wk) acc += wk * src[(r * sw + xt.idx[i * xt.n + k]) * ch + c] }
    across[(r * dw + i) * ch + c] = acc
  }
  for (let j = 0; j < dh; j++) for (let i = 0; i < dw * ch; i++) {
    let acc = 0
    for (let k = 0; k < yt.n; k++) { const wk = yt.w[j * yt.n + k]; if (wk) acc += wk * across[yt.idx[j * yt.n + k] * dw * ch + i] }
    out[j * dw * ch + i] = Math.min(255, Math.max(0, Math.round(acc)))
  }
  return out
}
