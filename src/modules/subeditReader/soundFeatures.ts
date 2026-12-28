/**
 * Sub-edit's reader on the device, stage 4: the sound as the talking models hear it (backend subedit_reader/sound.py,
 * itself Sound.swift mfcc and VoiceID.swift fbank), number for number, and media.py's loudness. Samples: mono
 * 16 kHz on the 16-bit scale (sound.ts readerSound). Doubles throughout, as numpy; the FFT is a plain radix-2.
 */

const RATE = 16000

/** |rfft(x, n)|² for x of length ≤ n (zero-padded), n a power of two: n/2 + 1 values */
function powerSpectrum(x: Float64Array, n: number, re: Float64Array, im: Float64Array): Float64Array {
  re.fill(0); im.fill(0)
  re.set(x.subarray(0, Math.min(x.length, n)))
  // bit reversal
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k)
        const a = i + k, b = i + k + len / 2
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr; im[b] = im[a] - ti
        re[a] += tr; im[a] += ti
      }
    }
  }
  const out = new Float64Array(n / 2 + 1)
  for (let k = 0; k <= n / 2; k++) out[k] = re[k] * re[k] + im[k] * im[k]
  return out
}

const EPS64 = 2.220446049250313e-16

/** 13 MFCCs every 10 ms as python_speech_features works them out (what LR-ASD was trained on): frames × 13 */
export function mfcc(samples: Float32Array): Float32Array[] {
  const frame = 400, hop = 160, nfft = 512, bands = 26, keep = 13
  const n = samples.length
  const count = n <= frame ? 1 : 1 + Math.ceil((n - frame) / hop)
  const emph = new Float64Array(n)
  if (n) emph[0] = samples[0]
  for (let i = 1; i < n; i++) emph[i] = samples[i] - 0.97 * samples[i - 1]
  const mel = (hz: number) => 2595 * Math.log10(1 + hz / 700)
  const hz = (m: number) => 700 * (10 ** (m / 2595) - 1)
  const top = mel(RATE / 2)
  const bins: number[] = []
  for (let k = 0; k < bands + 2; k++) bins.push(Math.floor(((nfft + 1) * hz((top * k) / (bands + 1))) / RATE))
  const bank: Float64Array[] = []
  for (let j = 0; j < bands; j++) {
    const row = new Float64Array(nfft / 2 + 1)
    for (let i = bins[j]; i < bins[j + 1]; i++) row[i] = (i - bins[j]) / (bins[j + 1] - bins[j])
    for (let i = bins[j + 1]; i < bins[j + 2]; i++) row[i] = (bins[j + 2] - i) / (bins[j + 2] - bins[j + 1])
    bank.push(row)
  }
  const dct: Float64Array[] = []
  for (let c = 0; c < keep; c++) {
    const scale = c === 0 ? Math.sqrt(1 / bands) : Math.sqrt(2 / bands)
    const lift = 1 + 11 * Math.sin((Math.PI * c) / 22)
    dct.push(Float64Array.from({ length: bands }, (_, k) => scale * lift * Math.cos((Math.PI * c * (2 * k + 1)) / (2 * bands))))
  }
  const re = new Float64Array(nfft), im = new Float64Array(nfft), buf = new Float64Array(frame)
  const out: Float32Array[] = []
  for (let f = 0; f < count; f++) {
    buf.fill(0)
    for (let i = 0; i < frame; i++) { const k = f * hop + i; if (k < n) buf[i] = emph[k] }
    const p = powerSpectrum(buf, nfft, re, im)
    let energy = 0
    for (let k = 0; k < p.length; k++) { p[k] /= nfft; energy += p[k] }
    const logs = new Float64Array(bands)
    for (let j = 0; j < bands; j++) {
      let s = 0
      for (let k = 0; k < p.length; k++) s += p[k] * bank[j][k]
      logs[j] = Math.log(s === 0 ? EPS64 : s)
    }
    const row = new Float32Array(keep)
    for (let c = 0; c < keep; c++) { let s = 0; for (let k = 0; k < bands; k++) s += logs[k] * dct[c][k]; row[c] = s }
    row[0] = Math.log(energy === 0 ? EPS64 : energy)
    out.push(row)
  }
  return out
}

/** 80 log-mel bands every 10 ms as Kaldi works them out (what WeSpeaker was trained on): frames × 80 */
export function fbank(samples: Float32Array): Float32Array[] {
  const frame = 400, hop = 160, nfft = 512, bands = 80
  const n = samples.length
  if (n < frame) return []
  const count = 1 + Math.floor((n - frame) / hop)
  const mel = (f: number) => 1127 * Math.log(1 + f / 700)
  const lo = mel(20), hi = mel(8000), d = (hi - lo) / (bands + 1)
  const freqs = Float64Array.from({ length: nfft / 2 }, (_, i) => mel((i * RATE) / nfft))
  const bank: Float64Array[] = []
  for (let b = 0; b < bands; b++) {
    const l = lo + b * d, c = l + d, r = l + 2 * d
    bank.push(Float64Array.from(freqs, f => (f > l && f < r ? (f <= c ? (f - l) / (c - l) : (r - f) / (r - c)) : 0)))
  }
  const win = Float64Array.from({ length: frame }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (frame - 1)))
  const re = new Float64Array(nfft), im = new Float64Array(nfft), fr = new Float64Array(frame), pre = new Float64Array(frame)
  const out: Float32Array[] = []
  for (let f = 0; f < count; f++) {
    let mean = 0
    for (let i = 0; i < frame; i++) { fr[i] = samples[f * hop + i]; mean += fr[i] }
    mean /= frame
    for (let i = 0; i < frame; i++) fr[i] -= mean
    pre[0] = fr[0] - 0.97 * fr[0]
    for (let i = 1; i < frame; i++) pre[i] = fr[i] - 0.97 * fr[i - 1]
    for (let i = 0; i < frame; i++) pre[i] *= win[i]
    const p = powerSpectrum(pre, nfft, re, im)
    const row = new Float32Array(bands)
    for (let b = 0; b < bands; b++) {
      let s = 0
      for (let k = 0; k < nfft / 2; k++) s += p[k] * bank[b][k]
      row[b] = Math.log(Math.max(1.1920929e-7, s))
    }
    out.push(row)
  }
  return out
}

/** How loud it is every 20 ms, scaled from the clip's quiet floor to 0–1 (media.py loudness) */
export function loudness(samples: Float32Array): Float64Array {
  const win = Math.trunc(RATE * 0.02)
  const n = samples.length >= win ? Math.floor((samples.length - win) / win) + 1 : 0
  if (n <= 0) return new Float64Array(0)
  const db = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    let e = 0
    for (let i = 0; i < win; i++) { const v = samples[k * win + i]; e += v * v }
    e /= win
    db[k] = 10 * Math.log10(Math.max(1e-10, e / (32768 * 32768)))
  }
  const s = Float64Array.from(db).sort()
  const floor = s[Math.trunc(s.length / 10)]
  const loud = s[Math.min(s.length - 1, Math.trunc((s.length * 95) / 100))]
  const span = Math.max(12, loud - floor)
  return Float64Array.from(db, v => Math.min(1, Math.max(0, (v - floor - 4) / span)))
}
