/**
 * Sub-edit's reader on the device, stage 4: who is talking, lips against sound (backend subedit_reader/talk.py,
 * itself TalkReader.swift). For every face the tracker followed, the lower half of the face is cut out 25 times a
 * second and given, with the sound of the same moments, to LR-ASD's three parts. One number per face per 40 ms:
 * above 0 talking. Ported line for line; the models run through injected runners (onnxruntime-web).
 */
import type { Runner } from './faces'
import { resize } from './resize'
import { mfcc } from './soundFeatures'
import type { Box } from './tracker'

export const FPS = 25
const SIDE = 112
const CHUNK = 48, EDGE = 9
const GROW = 1.0, LOWER = 0.0

export interface Track { piece: number; first: number; boxes: Box[] }
const lastOf = (t: Track) => t.first + t.boxes.length - 1

/** Every face's track at 25 a second: eased between readings over gaps under 0.4 s; wobble taken out by a median */
export function tracks(pieces: Array<[number, Array<[number, Box]>]>, startMs: number, endMs: number): Track[] {
  const tick = 1000 / FPS
  const out: Track[] = []
  for (const [pid, faces] of pieces) {
    let run: Array<[number, Box]> = []
    const close = () => {
      const r = run
      run = []
      if (r.length < 3) return
      const a = r[0], b = r[r.length - 1]
      const lo = Math.max(0, Math.ceil((a[0] - startMs) / tick))
      const hi = Math.floor((Math.min(b[0], endMs) - startMs) / tick)
      if (hi - lo < 4) return
      const boxes: Box[] = []
      let k = 0
      for (let i = lo; i <= hi; i++) {
        const t = startMs + i * tick
        while (k + 2 < r.length && r[k + 1][0] <= t) k++
        const p = r[k], q = r[k + 1]
        const f = Math.max(0, Math.min(1, (t - p[0]) / Math.max(1, q[0] - p[0])))
        boxes.push([0, 1, 2, 3].map(j => p[1][j] + (q[1][j] - p[1][j]) * f) as Box)
      }
      out.push({ piece: pid, first: lo, boxes: steady(boxes) })
    }
    for (const f of [...faces].sort((x, y) => x[0] - y[0])) {
      if (run.length && f[0] - run[run.length - 1][0] > 400) close()
      run.push(f)
    }
    close()
  }
  return out
}

/** A running median over half a second on place and size (TalkReader.steady) */
export function steady(b: Box[]): Box[] {
  const r = 6
  const med = (v: number[]) => v.map((_, i) => {
    const win = v.slice(Math.max(0, i - r), Math.min(v.length - 1, i + r) + 1).sort((x, y) => x - y)
    return win[Math.trunc(win.length / 2)]
  })
  const x = med(b.map(bb => bb[0] + bb[2] / 2)), y = med(b.map(bb => bb[1] + bb[3] / 2))
  const w = med(b.map(bb => bb[2])), h = med(b.map(bb => bb[3]))
  return b.map((_, i) => [x[i] - w[i] / 2, y[i] - h[i] / 2, w[i], h[i]])
}

/** The lower half of a face as LR-ASD was trained (mid grey past the edge), 112 × 112 (TalkReader.cut) */
export function cut(gray: Uint8Array, W: number, H: number, box: Box): Uint8Array {
  const half = (Math.max(box[2] * W, box[3] * H) / 2) * GROW
  const cx = (box[0] + box[2] / 2) * W
  const cy = (box[1] + box[3] / 2) * H + (0.4 + LOWER) * half
  const n = Math.max(8, Math.floor(1.4 * half + 0.5))
  const x0 = Math.floor(cx - 0.7 * half + 0.5), y0 = Math.floor(cy - 0.7 * half + 0.5)
  const src = new Uint8Array(n * n).fill(110)
  const ya = Math.max(0, -y0), yb = Math.min(n, H - y0), xa = Math.max(0, -x0), xb = Math.min(n, W - x0)
  if (yb > ya && xb > xa) for (let y = ya; y < yb; y++) src.set(gray.subarray((y0 + y) * W + x0 + xa, (y0 + y) * W + x0 + xb), y * n + xa)
  return resize(src, n, n, 1, SIDE, SIDE, n > SIDE ? 'area' : 'linear')
}

/** Chunks laid over a sequence: (where it starts, the first and past-the-last items it answers for) */
export function chunks(n: number): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = []
  let done = 0
  while (done < n) {
    const at = done === 0 ? 0 : done - EDGE
    const last = at + CHUNK >= n
    const to = last ? n : at + CHUNK - EDGE
    out.push([at, done, to])
    done = to
  }
  return out
}

/** LR-ASD in its three parts: what the lips do, what is heard, and whether they match */
export class TalkNet {
  constructor(private lips: Runner, private sound: Runner, private match: Runner) {}

  /** 48 mouth pictures → (48, 128) */
  async see(mouths: Uint8Array[]): Promise<Float32Array> {
    const data = new Float32Array(CHUNK * SIDE * SIDE)
    mouths.forEach((m, i) => data.set(m, i * SIDE * SIDE))
    const out = await this.lips.run({ mouths: { data, dims: [CHUNK, 1, SIDE, SIDE] } })
    return Object.values(out)[0].data
  }

  /** The whole sound (13 numbers every 10 ms) → 128 numbers every 40 ms */
  async hear(m: Float32Array[]): Promise<Float32Array[]> {
    const n = Math.trunc(m.length / 4)
    const out = Array.from({ length: n }, () => new Float32Array(128))
    for (const [at, frm, to] of chunks(n)) {
      const x = new Float32Array(CHUNK * 4 * 13)
      for (let k = 0; k < CHUNK * 4; k++) x.set(m[Math.min(n * 4 - 1, at * 4 + k)], k * 13)
      const h = Object.values(await this.sound.run({ sound: { data: x, dims: [1, CHUNK * 4, 13] } }))[0].data
      for (let i = frm; i < to; i++) out[i].set(h.subarray((i - at) * 128, (i - at + 1) * 128))
    }
    return out
  }

  /** One number for each 40 ms (over 0: talking), averaged over views of 2, 4 and 6 s */
  async compare(heard: Float32Array[], seen: Float32Array[]): Promise<Float32Array> {
    const n = seen.length
    const total = new Float64Array(n), views = new Float64Array(n)
    for (const length of [50, 100, 150]) {
      for (const off of [0, Math.trunc(length / 2)]) {
        if (off > 0 && n <= length) continue
        let at = -off
        while (at < n) {
          const a = Math.max(0, at), b = Math.min(n, at + length)
          at += length
          if (b - a < 8) continue
          const hd = new Float32Array((b - a) * 128), sn = new Float32Array((b - a) * 128)
          for (let i = a; i < b; i++) { hd.set(heard[i], (i - a) * 128); sn.set(seen[i], (i - a) * 128) }
          const s = Object.values(await this.match.run({ heard: { data: hd, dims: [1, b - a, 128] }, seen: { data: sn, dims: [1, b - a, 128] } }))[0].data
          for (let i = a; i < b; i++) { total[i] += s[i - a]; views[i] += 1 }
        }
      }
    }
    return Float32Array.from(total, (v, i) => (views[i] > 0 ? v / Math.max(1, views[i]) : 0))
  }
}

/**
 * Who talks, for every followed face: piece → its scores at ticks of 40 ms from startMs (empty without sound).
 * gray: the video at 25 a second at the lips size (picture.ts toGrayFull), as (tick, picture).
 */
export async function readTalk(net: TalkNet | null, gray: AsyncIterable<{ tick: number; data: Uint8Array | (() => Uint8Array) }>, W: number, H: number,
  startMs: number, endMs: number, samples: Float32Array | null, pieces: Array<[number, Array<[number, Box]>]>,
  progress?: (f: number) => void): Promise<Map<number, Map<number, number>>> {
  const out = new Map<number, Map<number, number>>()
  if (!samples || !net) return out
  const every = tracks(pieces, startMs, endMs)
  if (!every.length) return out
  const heard = await net.hear(mfcc(samples))
  const heardN = heard.length
  const order = every.map((_, k) => k).sort((a, b) => every[a].first - every[b].first)
  let nxt = 0
  const live: number[] = []
  const pictures = new Map<number, Uint8Array[]>()
  const total = Math.max(1, ((endMs - startMs) / 1000) * FPS)
  // (each followed face is scored as soon as its pictures are cut, beside the cutting of the rest; merged at the end
  // in the same order, as talk.py's thread pool does: nothing changes but the time)
  const results: Array<Promise<[number, number, Float32Array] | null>> = []

  const score = async (t: Track, pics: Uint8Array[]): Promise<[number, number, Float32Array] | null> => {
    const seen = Array.from({ length: pics.length }, () => new Float32Array(128))
    // (the 48-picture chunks don't depend on each other: asked together, so helper workers can take one each)
    await Promise.all(chunks(pics.length).map(async ([at, frm, to]) => {
      const px = pics.slice(at, at + CHUNK)
      while (px.length < CHUNK) px.push(px[px.length - 1])       // a short last chunk repeats its last picture
      const e = await net.see(px)
      for (let i = frm; i < to; i++) seen[i].set(e.subarray((i - at) * 128, (i - at + 1) * 128))
    }))
    const m = Math.min(seen.length, heardN - t.first)
    if (m < 8) return null
    return [t.piece, t.first, await net.compare(heard.slice(t.first, t.first + m), seen.slice(0, m))]
  }
  const finish = async (k: number) => {
    const pics = pictures.get(k) ?? []
    pictures.delete(k)
    if (pics.length) results.push(score(every[k], pics))
  }

  let tick = -1
  for await (const { tick: here, data: given } of gray) {
    if (here <= tick) continue
    // (the grey picture made only when a followed face needs its mouth cut from it)
    let made: Uint8Array | null = null
    const picture = () => (made ??= typeof given === 'function' ? given() : given)
    for (let i = tick + 1; i <= here; i++) {       // (a frame the decoder skipped: this one stands in for it)
      while (nxt < order.length && every[order[nxt]].first <= i) live.push(order[nxt++])
      for (const k of [...live]) {
        const t = every[k]
        if (lastOf(t) < i) { live.splice(live.indexOf(k), 1); continue }
        if (i >= t.first) {
          if (!pictures.has(k)) pictures.set(k, [])
          pictures.get(k)!.push(cut(picture(), W, H, t.boxes[i - t.first]))
          if (i === lastOf(t)) await finish(k)
        }
      }
    }
    tick = here
    progress?.(Math.min(1, here / total))
  }
  // (a track the video ended inside gets no scores, as on the iPhone)
  for (const r of await Promise.all(results)) {
    if (!r) continue
    const [piece, first, scores] = r
    if (!out.has(piece)) out.set(piece, new Map())
    scores.forEach((v, j) => out.get(piece)!.set(first + j, v))
  }
  return out
}
