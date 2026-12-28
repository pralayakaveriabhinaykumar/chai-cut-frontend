/**
 * Sub-edit's reader on the device, stage 5: where the eye goes, bodies and arms, and the crowd heard (backend
 * subedit_reader/attention.py, bodies.py, crowd.py), the inputs and the reading of the models' answers ported line
 * for line; the models run through injected runners (onnxruntime-web; YAMNet through MediaPipe for the web).
 */
import type { Runner, Tensor } from './faces'
import { resize } from './resize'
import type { Box, Pixels } from './tracker'

// ── Where the eye goes (UNISAL) ───────────────────────────────────────────────────

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225]
const r3 = (v: number) => (v >= 0 ? Math.floor(v * 1000 + 0.5) : -Math.floor(-v * 1000 + 0.5)) / 1000

/** The size UNISAL reads a picture of this shape at (unisal/data.py get_optimal_out_size): [h, w] */
export function unisalSize(h: number, w: number): [number, number] {
  const ar = h / w
  let best = -1, size: [number, number] = [0, 0]
  for (let n1 = 7; n1 < 14; n1++) for (let n2 = 7; n2 < 14; n2++) {
    if (n1 * n2 >= 100 && n1 * n2 <= 120) {
      const r = Math.min(ar, n1 / n2) / Math.max(ar, n1 / n2)
      if (r > best) { best = r; size = [n1, n2] }
    }
  }
  return [size[0] * 32, size[1] * 32]
}

export function unisalInput(p: Pixels): Tensor {
  const [h, w] = unisalSize(p.height, p.width)
  const img = resize(p.data, p.width, p.height, 3, w, h, 'lanczos4')
  const data = new Float32Array(3 * h * w)
  for (let i = 0; i < h * w; i++) for (let c = 0; c < 3; c++) {
    // RGB, each channel / 255, then the ImageNet mean and spread (in float32, as numpy)
    const v = Math.fround(img[i * 3 + 2 - c] / 255)
    data[c * h * w + i] = Math.fround(Math.fround(v - MEAN[c]) / STD[c])
  }
  return { data, dims: [1, 3, h, w] }
}

/** The frame's saliency map at UNISAL's size, 0–1 (its peak at 1) */
export class Attention {
  constructor(private model: (size: [number, number]) => Promise<Runner>) {}

  async map(p: Pixels): Promise<{ sal: Float64Array; w: number; h: number }> {
    const x = unisalInput(p)
    const res = Object.values(await (await this.model([x.dims[2], x.dims[3]])).run({ image: x }))[0]
    const out = res.data
    // (the map's own size: its last two dimensions)
    const h = res.dims[res.dims.length - 2], w = res.dims[res.dims.length - 1]
    let top = -Infinity
    for (let i = 0; i < out.length; i++) top = Math.max(top, out[i])
    const sal = Float64Array.from(out, v => (top > 0 ? v / top : v))
    return { sal, w, h }
  }
}

/** The map's mean over a box (fractions, top-left) */
export function meanOver(m: { sal: Float64Array; w: number; h: number }, box: Box): number | null {
  const x0 = Math.max(0, Math.trunc(box[0] * m.w)), x1 = Math.min(m.w - 1, Math.trunc((box[0] + box[2]) * m.w))
  const y0 = Math.max(0, Math.trunc(box[1] * m.h)), y1 = Math.min(m.h - 1, Math.trunc((box[1] + box[3]) * m.h))
  if (x1 < x0 || y1 < y0) return null
  let s = 0
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) s += m.sal[y * m.w + x]
  return s / ((x1 - x0 + 1) * (y1 - y0 + 1))
}

/** The map's weighted middle [x, y] and spread across, counting only its hotter half */
export function focus(m: { sal: Float64Array; w: number; h: number }): number[] | null {
  let mean = 0
  for (const v of m.sal) mean += v
  mean /= m.sal.length
  const col = new Float64Array(m.w), row = new Float64Array(m.h)
  let total = 0
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const v = Math.max(0, m.sal[y * m.w + x] - mean)
    col[x] += v; row[y] += v; total += v
  }
  if (total <= 0) return null
  let mx = 0, my = 0, sxx = 0
  for (let x = 0; x < m.w; x++) { const f = (x + 0.5) / m.w; mx += col[x] * f; sxx += col[x] * f * f }
  for (let y = 0; y < m.h; y++) my += row[y] * ((y + 0.5) / m.h)
  mx /= total; my /= total; sxx /= total
  return [r3(mx), r3(my), r3(Math.sqrt(Math.max(0, sxx - mx * mx)))]
}

// ── Bodies (YOLOX-nano) and arms and hands (RTMO-s) ─────────────────────────────────

const BODY_FLOOR = 0.4, POSE_PERSON = 0.5, JOINT = 0.3
const L_SHOULDER = 5, R_SHOULDER = 6, L_ELBOW = 7, R_ELBOW = 8, L_WRIST = 9, R_WRIST = 10

/** rtmlib's input: BGR, letterboxed into a side × side square of grey 114, raw pixel values; and the scale used */
export function letterbox(p: Pixels, side: number): { x: Tensor; ratio: number } {
  const ratio = Math.min(side / p.height, side / p.width)
  const w = Math.trunc(p.width * ratio), h = Math.trunc(p.height * ratio)
  const img = resize(p.data, p.width, p.height, 3, w, h, 'linear')
  const data = new Float32Array(3 * side * side).fill(114)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) data[c * side * side + y * side + x] = img[(y * w + x) * 3 + c]
  return { x: { data, dims: [1, 3, side, side] }, ratio }
}

function nms(boxes: number[][], scores: number[], thr: number): number[] {
  // np.argsort(-scores): quicksort, not stable; ties are rare between float scores
  let order = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a])
  const keep: number[] = []
  while (order.length) {
    const i = order.shift()!
    keep.push(i)
    order = order.filter(j => {
      const xx1 = Math.max(boxes[i][0], boxes[j][0]), yy1 = Math.max(boxes[i][1], boxes[j][1])
      const xx2 = Math.min(boxes[i][2], boxes[j][2]), yy2 = Math.min(boxes[i][3], boxes[j][3])
      const inter = Math.max(0, xx2 - xx1) * Math.max(0, yy2 - yy1)
      const a = (boxes[i][2] - boxes[i][0]) * (boxes[i][3] - boxes[i][1]), b = (boxes[j][2] - boxes[j][0]) * (boxes[j][3] - boxes[j][1])
      return inter / Math.max(1e-9, a + b - inter) <= thr
    })
  }
  return keep
}

export class Bodies {
  constructor(private det: Runner, private pose: Runner, private detIn = 'input', private poseIn = 'input') {}

  /** People seen, as boxes (fractions, top-left) */
  async bodies(p: Pixels): Promise<Box[]> {
    const { x, ratio } = letterbox(p, 416)
    return bodiesFrom(Object.values(await this.det.run({ [this.detIn]: x }))[0], ratio, p.width, p.height)
  }

  /** People's arms and hands (Frame.hp) */
  async poses(p: Pixels): Promise<number[][]> {
    const { x, ratio } = letterbox(p, 640)
    const out = Object.values(await this.pose.run({ [this.poseIn]: x }))
    return posesFrom(out[0], out[1], ratio, p.width, p.height)
  }
}

/** YOLOX's rows [x1 y1 x2 y2 score] (NMS inside) → boxes */
export function bodiesFrom(dets: Tensor, ratio: number, W: number, H: number): Box[] {
  const n = dets.dims[1], k = dets.dims[2]
  const out: Box[] = []
  for (let i = 0; i < n; i++) {
    const d = dets.data.subarray(i * k, i * k + k)
    if (d[4] < BODY_FLOOR) continue
    const x1 = Math.max(0, d[0] / ratio), y1 = Math.max(0, d[1] / ratio), x2 = Math.min(W, d[2] / ratio), y2 = Math.min(H, d[3] / ratio)
    if (x2 - x1 > 1 && y2 - y1 > 1) out.push([x1 / W, y1 / H, (x2 - x1) / W, (y2 - y1) / H])
  }
  return out
}

/** RTMO's people and joints → SceneReader.poses' rows */
export function posesFrom(dets: Tensor, kps: Tensor, ratio: number, W: number, H: number): number[][] {
  const n = dets.dims[1]
  if (!n) return []
  const dk = dets.dims[2], J = kps.dims[2], kk = kps.dims[3]
  const boxes: number[][] = [], scores: number[] = []
  for (let i = 0; i < n; i++) { const d = dets.data.subarray(i * dk, i * dk + dk); boxes.push([d[0], d[1], d[2], d[3]]); scores.push(d[4]) }
  const keep = nms(boxes, scores, 0.45).filter(i => scores[i] >= POSE_PERSON)
  const rows: number[][] = []
  for (const i of keep) {
    const at = (j: number): [number, number] | null => {
      const o = (i * J + j) * kk
      if (kps.data[o + 2] <= JOINT) return null
      return [kps.data[o] / ratio / W, kps.data[o + 1] / ratio / H]
    }
    const ls = at(L_SHOULDER), rs = at(R_SHOULDER)
    if (!ls || !rs) continue
    const sw = Math.abs(ls[0] - rs[0])
    if (sw < 0.02) continue
    const cx = (ls[0] + rs[0]) / 2, sy = (ls[1] + rs[1]) / 2
    let hand = [-9, -9, -9, -9, -9]
    const lw = at(L_WRIST), rw = at(R_WRIST)
    if (lw && rw) {
      const apart = Math.hypot(lw[0] - rw[0], lw[1] - rw[1]) / sw
      const wy = (lw[1] + rw[1]) / 2
      const le = at(L_ELBOW), re = at(R_ELBOW)
      const lift = le && re ? ((le[1] + re[1]) / 2 - wy) / sw : -9
      const up = (sy - Math.min(lw[1], rw[1])) / sw
      hand = [r3(apart), r3(lift), r3(up), r3((lw[0] + rw[0]) / 2), r3(wy)]
    } else if (lw || rw) {
      const w = (lw || rw)!
      hand = [-9, -9, r3((sy - w[1]) / sw), -9, -9]
    }
    rows.push([r3(cx), r3(sy), r3(sw), ...hand])
  }
  return rows
}

// ── The crowd heard (YAMNet) ────────────────────────────────────────────────────────

/** YAMNet's scores for one window of 15,600 samples (0.975 s, ±1 floats): category name → score */
export interface SoundClassifier { classify(win: Float32Array, rate: number): Record<string, number> | null }

const RATE = 16000, WINDOW = 15600, STEP_MS = 500
const KINDS: string[][] = [['Applause'], ['Clapping'], ['Laughter', 'Belly laugh', 'Giggle', 'Snicker', 'Chuckle, chortle'], ['Cheering'], ['Crowd']]
const r2 = (v: number) => Math.floor(v * 100 + 0.5) / 100

/** Rows every 500 ms: [source ms at the window's start, applause, clapping, laughter, cheering, crowd] */
export function hearCrowd(clf: SoundClassifier | null, samples: Float32Array | null, startMs: number): number[][] | null {
  if (!clf || !samples || !samples.length) return null
  const x = Float32Array.from(samples, v => v / 32768)
  const rows: number[][] = []
  const step = (RATE * STEP_MS) / 1000
  for (let at = 0; at < Math.max(1, x.length - step + 1); at += step) {
    let win = x.subarray(at, at + WINDOW)
    if (win.length < WINDOW / 2) break
    if (win.length < WINDOW) { const w2 = new Float32Array(WINDOW); w2.set(win); win = w2 }
    const score = clf.classify(win, RATE)
    if (!score) continue
    const pyRound = (v: number) => { const f = Math.floor(v), d = v - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1 }
    rows.push([pyRound(startMs + (at * 1000) / RATE), ...KINDS.map(names => r2(Math.max(...names.map(n => score[n] ?? 0))))])
  }
  return rows
}
