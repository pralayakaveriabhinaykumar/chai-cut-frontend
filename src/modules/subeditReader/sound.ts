/**
 * Sub-edit's reader on the device, stage 2: the sound as the server reader hears it (media.py sound: FFmpeg
 * `-ac 1 -ar 16000 -f f32le`, × 32768): one channel at 16,000 numbers a second, on the 16-bit scale.
 *
 * From the decoder's channels (WebCodecs AudioDecoder, at the file's own rate): two channels folded into one as
 * FFmpeg 9 does it, (left + right) × √½ (measured on the test clips 2026-12-28; NOT the average: loud stereo
 * goes past full scale, and the server hears it that way), then resampled the way FFmpeg's resampler (swresample) does by default: a Kaiser-windowed sinc
 * (β 9) 32 taps wide at the lower of the two rates, cut off at 97% of its Nyquist frequency, each output sample
 * placed exactly (swresample quantises the place to 1/1024 of a sample and blends; the difference is far below
 * the 16-bit scale). The node tests compare it with FFmpeg's own on the test clips (lab stage 2).
 */

/** The modified Bessel function I0 (for the Kaiser window) */
function bessel0(x: number): number {
  let sum = 1, term = 1
  const q = (x * x) / 4
  for (let k = 1; k < 50; k++) {
    term *= q / (k * k)
    sum += term
    if (term < sum * 1e-17) break
  }
  return sum
}

export interface ResampleOptions {
  /** Taps at the lower rate (swresample's filter_size) */
  size?: number
  cutoff?: number
  beta?: number
}

/** Mono samples at `from` a second → at `to` a second */
export function resample(x: Float32Array, from: number, to: number, opts: ResampleOptions = {}): Float32Array {
  if (from === to) return Float32Array.from(x)
  const size = opts.size ?? 32, cutoff = opts.cutoff ?? 0.97, beta = opts.beta ?? 9
  const factor = Math.min(1, to / from) * cutoff
  const half = Math.ceil(size / factor / 2)          // taps each side of the output sample's place
  const n = Math.floor((x.length * to) / from)
  const out = new Float32Array(n)
  const i0b = bessel0(beta)
  const taps = new Float64Array(2 * half)
  for (let k = 0; k < n; k++) {
    const pos = (k * from) / to
    const base = Math.floor(pos)
    const frac = pos - base
    let sum = 0, norm = 0
    for (let j = 0; j < 2 * half; j++) {
      const d = j - half + 1 - frac                    // distance from the place, in input samples
      const t = d / half
      const w = Math.abs(t) >= 1 ? 0 : bessel0(beta * Math.sqrt(1 - t * t)) / i0b
      const s = d === 0 ? 1 : Math.sin(Math.PI * d * factor) / (Math.PI * d * factor)
      taps[j] = w * s
      norm += taps[j]
    }
    for (let j = 0; j < 2 * half; j++) {
      const i = base + j - half + 1
      if (i >= 0 && i < x.length) sum += taps[j] * x[i]
    }
    out[k] = norm ? sum / norm : 0
  }
  return out
}

/** The decoder's channels as one: two as FFmpeg folds stereo, (L + R) × √½ (the editing copy always has one or
 * two channels: proxyArgs -ac 2); more, their average (not what FFmpeg does for surround: never met here) */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return Float32Array.from(channels[0])
  const n = Math.min(...channels.map(c => c.length))
  const out = new Float32Array(n)
  const gain = channels.length === 2 ? Math.SQRT1_2 : 1 / channels.length
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i]
  for (let i = 0; i < n; i++) out[i] *= gain
  return out
}

/** The reader's sound: mono, 16 kHz, on the 16-bit scale (±32768) */
export function readerSound(channels: Float32Array[], rate: number): Float32Array {
  const y = resample(toMono(channels), rate, 16000)
  for (let i = 0; i < y.length; i++) y[i] *= 32768
  return y
}
