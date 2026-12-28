/**
 * Sub-edit's reader on the device, stage 5: camera cuts and black bars (backend subedit_reader/cuts.py, itself
 * SceneReader.swift's regionHistograms / cut check / BarFinder and CutFinder3.swift), rule for rule. Pictures are
 * BGR. numpy's float32 arrays are worked in doubles here (thumbnails rounded to float32 as numpy stores them).
 */

/** Swift's .rounded(): halves away from zero */
const rnd = (x: number) => (x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5))

// ── The old reader's cut check: colour histograms of a 4 × 4 grid ───────────────

const histCache = new Map<string, { idx: Int32Array; region: Int32Array; counts: Float32Array }>()

/** Colour histograms (8 levels each of R, G, B) of a 4 × 4 grid of regions, each summing to 1: 16 × 512 */
export function regionHistograms(bgr: Uint8Array, w: number, h: number): Float32Array {
  const key = `${w}x${h}`
  let c = histCache.get(key)
  if (!c) {
    const sy = Math.max(1, Math.trunc(h / 64)), sx = Math.max(1, Math.trunc(w / 96))
    const idx: number[] = [], region: number[] = []
    const counts = new Float32Array(16)
    for (let y = 0; y < h; y += sy) for (let x = 0; x < w; x += sx) {
      const r = Math.min(3, Math.trunc((y * 4) / h)) * 4 + Math.min(3, Math.trunc((x * 4) / w))
      idx.push((y * w + x) * 3); region.push(r); counts[r]++
    }
    c = { idx: Int32Array.from(idx), region: Int32Array.from(region), counts }
    histCache.set(key, c)
  }
  const bins = new Float32Array(16 * 512)
  for (let k = 0; k < c.idx.length; k++) {
    const o = c.idx[k]
    bins[c.region[k] * 512 + (bgr[o + 2] >> 5) * 64 + (bgr[o + 1] >> 5) * 8 + (bgr[o] >> 5)]++
  }
  for (let r = 0; r < 16; r++) { const n = Math.max(1, c.counts[r]); for (let b = 0; b < 512; b++) bins[r * 512 + b] = Math.fround(bins[r * 512 + b] / n) }
  return bins
}

/** How much of the picture changed colour: the share of regions whose histograms differ by more than 0.6 */
export function share(a: Float32Array, b: Float32Array): number {
  let n = 0
  for (let r = 0; r < 16; r++) {
    let d = 0
    for (let k = 0; k < 512; k++) d = Math.fround(d + Math.abs(a[r * 512 + k] - b[r * 512 + k]))
    if (d > 0.6) n++
  }
  return n / 16
}

// ── Black bars ──────────────────────────────────────────────────────────────────

export class BarFinder {
  static rows = 96
  static cols = 96
  darkRows = new Float64Array(BarFinder.rows)
  darkCols = new Float64Array(BarFinder.cols)
  rowShare = new Float64Array(BarFinder.rows)
  colShare = new Float64Array(BarFinder.cols)
  frames = 0
  private idx: { ry: number[]; rx: number[]; cx: number[]; cy: number[]; key: string } | null = null

  add(bgr: Uint8Array, W: number, H: number): void {
    if (!this.idx || this.idx.key !== `${W}x${H}`) {
      const range = (n: number, step: number) => { const v: number[] = []; for (let i = 0; i < n; i += step) v.push(i); return v }
      this.idx = {
        key: `${W}x${H}`,
        ry: Array.from({ length: BarFinder.rows }, (_, i) => Math.min(H - 1, Math.trunc((i * H) / BarFinder.rows))),
        rx: range(W, Math.max(1, Math.trunc(W / 64))),
        cx: Array.from({ length: BarFinder.cols }, (_, i) => Math.min(W - 1, Math.trunc((i * W) / BarFinder.cols))),
        cy: range(H, Math.max(1, Math.trunc(H / 64))),
      }
    }
    const lum = (y: number, x: number) => { const o = (y * W + x) * 3; return (bgr[o] + bgr[o + 1] * 2 + bgr[o + 2]) >> 2 }
    const { ry, rx, cx, cy } = this.idx
    ry.forEach((y, i) => {
      let d = 0
      for (const x of rx) if (lum(y, x) < 28) d++
      if (d * 5 >= rx.length * 3) this.darkRows[i]++
      this.rowShare[i] += d / Math.max(1, rx.length)
    })
    cx.forEach((x, i) => {
      let d = 0
      for (const y of cy) if (lum(y, x) < 28) d++
      if (d * 5 >= cy.length * 3) this.darkCols[i]++
      this.colShare[i] += d / Math.max(1, cy.length)
    })
    this.frames++
  }

  /** The picture inside the bars [x, y, w, h] (fractions), null when there are none */
  picture(): number[] | null {
    if (this.frames < 3) return null
    const f = this.frames
    const edges = (shr: Float64Array, dark: Float64Array): [number, number] => {
      const n = shr.length
      const avg = Array.from({ length: n }, (_, i) => {
        let s = 0
        const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2)
        for (let j = a; j <= b; j++) s += shr[j] / f
        return s / (b - a + 1)
      })
      let a = 0, b = n - 1
      while (a < b && avg[a] >= 0.6) a++
      while (b > a && avg[b] >= 0.6) b--
      const lo = a, hi = n - 1 - b
      if (!(lo >= 3 && hi >= 3 && Math.abs(lo - hi) <= 3)) return [0, 0]
      const mean = (idx: number[]) => { const v = idx.filter(k => k >= 0 && k < n); return v.reduce((s, k) => s + shr[k] / f, 0) / Math.max(1, v.length) }
      const always = (l: number, h: number) => { let c = 0, len = 0; for (let k = l; k < h; k++) { len++; if (dark[k] >= f * 0.97) c++ } return c >= Math.max(0, len) * 0.7 }
      if (!(always(0, lo - 1) && always(b + 2, n))) return [0, 0]
      if (!(mean([lo - 3, lo - 2]) - mean([lo + 2, lo + 3, lo + 4]) > 0.25 && mean([b + 2, b + 3]) - mean([b - 2, b - 3, b - 4]) > 0.25)) return [0, 0]
      return [lo, hi]
    }
    const [top, bottom] = edges(this.rowShare, this.darkRows)
    const [left, right] = edges(this.colShare, this.darkCols)
    const n = BarFinder.rows, m = BarFinder.cols
    const y0 = top >= 3 ? (top + 1) / n : 0, y1 = bottom >= 3 ? 1 - (bottom + 1) / n : 1
    const x0 = left >= 3 ? (left + 1) / m : 0, x1 = right >= 3 ? 1 - (right + 1) / m : 1
    if (y1 - y0 < 0.3 || x1 - x0 < 0.4) return null
    if (y0 === 0 && y1 === 1 && x0 === 0 && x1 === 1) return null
    return [x0, y0, x1 - x0, y1 - y0]
  }
}

// ── CutFinder3 ──────────────────────────────────────────────────────────────────

const P = {
  T1: 0.25, T2: 0.2, Tret: 0.2, dim: 5, blackDebounce: 400, Tb: 0.2, Td: 12, Ts: 0.3, runMs: 90, dissMergeMs: 500, dissIsoMs: 500,
  gapMs: 200, lagMs: 1600, gateLagMs: 300, baseMs: 100, busy: 0.1, minSS: 0.25, dissSS: 0.1, doubleMs: 300, hardSS: 0.5, hardRet: 0.4,
  hardGapMs: 200, whipSh: 0.6, whipAct: 0.06, whipFit: 0.85, insetN: 6, zoomMatch: 0.6,
}

const W = 64, H = 36, BX = 8, BY = 4, BW = W / BX, BH = H / BY, FLAT = 3.0, SR = 2
const SHIFTS: Array<[number, number]> = []
for (let sy = -SR; sy <= SR; sy++) for (let sx = -SR; sx <= SR; sx++) SHIFTS.push([sy, sx])

/** A fed frame: the 64 × 36 thumbnail and its 32 blocks' means and spreads */
interface Img { l: Float64Array; mean: Float64Array; sd: Float64Array }

interface Row {
  t: number; lm: number; lsd: number; ss1: number; mask: number; ss2: number; mad: number; sret: number; madret: number; retDone: boolean
  blr: number; bld: number; ds: number; dsMask: number; sh: number; gdx: number; gdy: number; gfit: number; g0: number; stm: number; str: number
}
const newRow = (t: number, lm: number, lsd: number): Row => ({ t, lm, lsd, ss1: 0, mask: 0, ss2: 0, mad: 0, sret: 1, madret: 255, retDone: false,
  blr: 1, bld: 0, ds: 0, dsMask: 0, sh: 0, gdx: 0, gdy: 0, gfit: 0, g0: 0, stm: 0, str: 0 })
const isBlack = (r: Row) => r.lm < 1.5 && r.lsd < 2.5

const thumbCache = new Map<string, { idx: Int32Array; cell: Int32Array; count: Float32Array }>()

/** The 64 × 36 grey thumbnail (each cell: the average of a 4 × 4 grid of points), as float32 values */
export function thumb(bgr: Uint8Array, w: number, h: number): Float64Array {
  const key = `${w}x${h}`
  let c = thumbCache.get(key)
  if (!c) {
    const idx: number[] = [], cell: number[] = []
    const count = new Float32Array(W * H)
    for (let cy = 0; cy < H; cy++) {
      const y0 = Math.trunc((cy * h) / H), y1 = Math.trunc(((cy + 1) * h) / H)
      for (let cx = 0; cx < W; cx++) {
        const x0 = Math.trunc((cx * w) / W), x1 = Math.trunc(((cx + 1) * w) / W)
        for (let y = y0; y < y1; y += Math.max(1, Math.trunc((y1 - y0) / 4))) for (let x = x0; x < x1; x += Math.max(1, Math.trunc((x1 - x0) / 4))) {
          idx.push((y * w + x) * 3); cell.push(cy * W + cx); count[cy * W + cx]++
        }
      }
    }
    c = { idx: Int32Array.from(idx), cell: Int32Array.from(cell), count }
    thumbCache.set(key, c)
  }
  const s = new Float64Array(W * H)
  for (let k = 0; k < c.idx.length; k++) { const o = c.idx[k]; s[c.cell[k]] += bgr[o] + 2 * bgr[o + 1] + bgr[o + 2] }
  return Float64Array.from(s, (v, i) => Math.fround(Math.fround(v) / (Math.max(1, c!.count[i]) * 4)))
}

function blockStats(l: Float64Array): { mean: Float64Array; sd: Float64Array } {
  const mean = new Float64Array(32), sd = new Float64Array(32)
  for (let b = 0; b < 32; b++) {
    const by = Math.trunc(b / BX) * BH, bx = (b % BX) * BW
    let s = 0, q = 0
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const v = l[(by + y) * W + bx + x]; s += v; q += v * v }
    const m = s / (BH * BW)
    mean[b] = m
    sd[b] = Math.sqrt(Math.max(0, q / (BH * BW) - m * m))
  }
  return { mean, sd }
}

const popcount = (v: number) => { v = v >>> 0; let c = 0; while (v) { c += v & 1; v >>>= 1 } return c }

export class CutFinder3 {
  fedMs: number
  histN: number
  retN: number
  K: number
  imgs = new Map<number, Img>()
  rows: Row[] = []
  base = 0
  n = 0
  lastFed = -1e9
  decidedHard = 1
  decidedDiss = 0
  lastBlackEdge = -1e9
  dissRun: Array<[number, number, number, number]> = []
  pending: Array<[number, string, number, number]> = []
  olds: number[] = []
  raw: Array<[number, string]> = []
  own: Array<[number, string, boolean]> = []
  bases: number[] = []
  ring: Array<[number, Float64Array]> = []
  events: Array<[number, string]> = []
  stats: Record<string, number> = {}
  fresh: number[] = []
  added: number[] = []

  constructor(frameMs: number) {
    const f = Math.max(1, frameMs)
    this.fedMs = f * Math.max(1, Math.ceil(27.5 / f))
    this.histN = Math.max(4, rnd(500 / this.fedMs))
    this.retN = Math.max(3, rnd(250 / this.fedMs))
    this.K = Math.max(4, rnd(333 / this.fedMs))
  }

  private stat(k: string) { this.stats[k] = (this.stats[k] ?? 0) + 1 }
  wants(t: number): boolean { return t - this.lastFed >= this.fedMs - 1 }
  row(i: number): Row { return this.rows[i - this.base] }
  has(i: number): boolean { return this.base <= i && i < this.n }

  change(i: number, j: number): [number, number] {
    const a = this.imgs.get(i), b = this.imgs.get(j)
    if (!a || !b) return [0, 0]
    let badN = 0, nAll = 0, mask = 0
    const N = BH * BW
    for (let blk = 0; blk < 32; blk++) {
      const fa = a.sd[blk] < FLAT, fb = b.sd[blk] < FLAT
      const both = fa && fb
      let bad: boolean, counted: boolean
      if (both) { bad = Math.abs(a.mean[blk] - b.mean[blk]) > 20; counted = bad }
      else if (fa) { bad = true; counted = true }
      else {
        counted = true
        // the best zero-mean correlation of i's block with j's block slid ±2 px (inside the picture, j's not flat)
        const by = Math.trunc(blk / BX) * BH, bx = (blk % BX) * BW
        let best = -Infinity, any = false
        for (const [sy, sx] of SHIFTS) {
          const y0 = by + sy, x0 = bx + sx
          if (!(y0 >= 0 && x0 >= 0 && x0 + BW <= W && y0 + BH <= H)) continue
          let s = 0, q = 0
          for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const v = b.l[(y0 + y) * W + x0 + x]; s += v; q += v * v }
          const mj = s / N, sdj = Math.sqrt(Math.max(0, q / N - mj * mj))
          if (sdj < FLAT) continue
          let c = 0
          for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) c += (a.l[(by + y) * W + bx + x] - a.mean[blk]) * (b.l[(y0 + y) * W + x0 + x] - mj)
          const corr = c / N / (a.sd[blk] * sdj)
          any = true
          if (corr > best) best = corr
        }
        const bst = Math.max(any ? best : -1, -1)
        bad = (bst < -0.5 ? 1 : Math.max(0, 1 - bst)) > 0.5
      }
      if (counted) nAll++
      if (bad) { badN++; mask |= 1 << blk }
    }
    return [nAll ? badN / nAll : 0, mask | 0]
  }

  mad(i: number, j: number): number {
    const a = this.imgs.get(i), b = this.imgs.get(j)
    if (!a || !b) return 0
    let s = 0
    for (let k = 0; k < W * H; k++) s += Math.abs(a.l[k] - b.l[k])
    return s / (W * H)
  }

  still(i: number, j: number): number {
    const a = this.imgs.get(i), b = this.imgs.get(j)
    if (!a || !b) return 0
    let mask = 0
    for (let blk = 0; blk < 32; blk++) {
      if (!(a.sd[blk] >= FLAT && b.sd[blk] >= FLAT)) continue
      const by = Math.trunc(blk / BX) * BH, bx = (blk % BX) * BW
      let d = 0
      for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) d += Math.abs(a.l[(by + y) * W + bx + x] - b.l[(by + y) * W + bx + x])
      d /= BH * BW
      if (d < Math.max(3, 0.2 * Math.min(a.sd[blk], b.sd[blk]))) mask |= 1 << blk
    }
    return mask | 0
  }

  gshift(i: number, j: number): [number, number, number, number] {
    const a = this.imgs.get(i), b = this.imgs.get(j)
    if (!a || !b) return [0, 0, 0, 0]
    let best = 1e9, bx = 0, by = 0, z = 0
    for (let dy = -3; dy <= 3; dy++) for (let dx = -6; dx <= 6; dx++) {
      let s = 0, n = 0
      for (let y = Math.max(0, dy); y < Math.min(H, H + dy); y += 2) for (let x = Math.max(0, dx); x < Math.min(W, W + dx); x += 2) {
        s += Math.abs(a.l[y * W + x] - b.l[(y - dy) * W + x - dx]); n++
      }
      const v = s / n
      if (dx === 0 && dy === 0) z = v
      if (v < best) { best = v; bx = dx; by = dy }
    }
    return [bx, by, best, z]
  }

  static band(mask: number, tol: number): boolean {
    const ch: number[] = []
    for (let k = 0; k < 32; k++) if ((mask >>> k) & 1) ch.push(k)
    if (!ch.length) return true
    for (const vs of [[0, 1], [6, 7], []]) for (const hs of [[0], [3], []]) {
      if (!vs.length && !hs.length) continue
      if (ch.filter(k => !(vs.includes(k % 8) || hs.includes(Math.trunc(k / 8)))).length <= tol) return true
    }
    return false
  }

  feed(t: number, l: Float64Array): void {
    this.lastFed = t
    const { mean, sd } = blockStats(l)
    let lm = 0
    for (let k = 0; k < l.length; k++) lm += l[k]
    lm /= l.length
    let v = 0
    for (let k = 0; k < l.length; k++) v += (l[k] - lm) ** 2
    const lsd = Math.sqrt(v / l.length)
    const i = this.n
    this.imgs.set(i, { l, mean, sd })
    this.rows.push(newRow(t, lm, lsd))
    this.n++
    const r = this.rows[i - this.base]
    let g = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W - 1; x++) g += Math.abs(l[y * W + x + 1] - l[y * W + x])
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) g += Math.abs(l[(y + 1) * W + x] - l[y * W + x])
    r.sh = g / (W * H * 2)
    if (i >= 1) {
      ;[r.ss1, r.mask] = this.change(i, i - 1)
      r.mad = this.mad(i, i - 1)
      if (i >= 2) r.ss2 = this.change(i, i - 2)[0]
      r.stm = this.still(i, i - 1)
      if (r.mad >= 2) [r.gdx, r.gdy, r.gfit, r.g0] = this.gshift(i, i - 1)
    }
    if (t - (this.ring.length ? this.ring[this.ring.length - 1][0] : -1e9) >= 95) {
      this.ring.push([t, l])
      while (this.ring.length && t - this.ring[0][0] > 3000) this.ring.shift()
    }
    const j = i - this.retN
    if (j >= 1 && this.has(j)) this.settleReturn(j, i)
    const d = i - this.K
    if (d - this.K >= 0 && this.imgs.has(d - this.K) && this.imgs.has(i) && this.imgs.has(d) && this.has(d)) {
      const A = this.imgs.get(d - this.K)!.l, B = this.imgs.get(i)!.l, M = this.imgs.get(d)!.l
      let num = 0, den = 0, dab = 0
      for (let k = 0; k < A.length; k++) { const u = B[k] - A[k]; num += (M[k] - A[k]) * u; den += u * u; dab += Math.abs(u) }
      const al = den > 0 ? Math.max(0, Math.min(1, num / den)) : 0.5
      let res = 0
      for (let k = 0; k < A.length; k++) res += Math.abs(M[k] - (A[k] + al * (B[k] - A[k])))
      const rd = this.row(d)
      rd.blr = res / Math.max(1, dab)
      rd.bld = dab / A.length
      if (rd.blr <= P.Tb && rd.bld >= P.Td) [rd.ds, rd.dsMask] = this.change(i, d - this.K)
    }
    while (this.decidedHard <= i - this.retN && this.decidedHard <= i - 1) { this.decideHard(this.decidedHard); this.decidedHard++ }
    while (this.decidedDiss <= i - this.K) { this.decideDiss(this.decidedDiss, false); this.decidedDiss++ }
    this.release(t - P.lagMs)
    const keepImg = Math.max(2 * this.K, this.histN) + this.retN + 3
    for (const k of [...this.imgs.keys()]) if (k < i - keepImg) this.imgs.delete(k)
    while (this.rows.length && t - this.rows[0].t > 4000) { this.rows.shift(); this.base++ }
  }

  settleReturn(j: number, last: number): void {
    const r = this.row(j)
    if (r.retDone) return
    r.retDone = true
    if (this.has(j + this.retN) || this.imgs.has(j + this.retN)) r.str = this.still(j + this.retN, j - 1)
    if (r.ss1 >= 0.08 || r.mad >= 8) {
      let sr = 1, mr = 255
      for (let k = 1; k <= this.retN; k++) if (j + k <= last) { sr = Math.min(sr, this.change(j + k, j - 1)[0]); mr = Math.min(mr, this.mad(j + k, j - 1)) }
      r.sret = sr
      r.madret = mr
    }
  }

  decideHard(i: number): void {
    if (!(this.has(i) && this.has(i - 1))) return
    const r = this.row(i), q = this.row(i - 1)
    if (isBlack(r) !== isBlack(q)) {
      if (r.t - this.lastBlackEdge > P.blackDebounce) this.pending.push([r.t, 'black', 0, 0])
      this.lastBlackEdge = r.t
      return
    }
    if (isBlack(r) || (r.lm < P.dim && q.lm < P.dim)) return
    const z = r.ss1
    if (!(z >= P.T1 && z >= q.ss1 && this.has(i + 1) && z >= this.row(i + 1).ss1)) return
    const lo = Math.max(this.base + 1, i - this.histN)
    const prev: number[] = []
    for (let k = lo; k < Math.max(lo, i - 1); k++) prev.push(this.row(k).ss1)
    prev.sort((a, b) => a - b)
    const typ = prev.length ? prev[Math.trunc(prev.length / 2)] : 0
    if (z - typ < P.T2) return
    if (!r.retDone) this.settleReturn(i, this.n - 1)
    if (this.row(i).sret < P.Tret) { this.stat('flash'); return }
    if (CutFinder3.band(r.mask, 1)) { this.stat('band'); return }
    this.pending.push([r.t, 'cut', 0, 0])
  }

  decideDiss(i: number, force: boolean): void {
    let cand = false
    if (this.has(i) && this.has(i - this.K) && this.has(i + this.K)) {
      const r = this.row(i)
      cand = !isBlack(r) && r.blr <= P.Tb && r.bld >= P.Td && r.ds >= P.Ts && !CutFinder3.band(r.dsMask, 2)
    }
    if (cand) {
      const r = this.row(i)
      if (this.dissRun.length && r.t - this.dissRun[this.dissRun.length - 1][1] > P.dissMergeMs) this.flushDiss()
      this.dissRun.push([i, r.t, this.row(i - this.K).t, this.row(i + this.K).t])
    } else if (this.dissRun.length && this.has(i) && (this.row(i).t - this.dissRun[this.dissRun.length - 1][1] > P.dissMergeMs || force)) {
      this.flushDiss()
    }
  }

  flushDiss(): void {
    const run = this.dissRun
    this.dissRun = []
    if (!run.length || run[run.length - 1][1] - run[0][1] < P.runMs) return
    this.pending.push([run[Math.trunc(run.length / 2)][1], 'dissolve', run[0][2], run[run.length - 1][3]])
  }

  offerOld(t: number): void {
    this.olds.push(t)
    this.bases.push(t)
    while (this.bases.length && t - this.bases[0] > 10_000) this.bases.shift()
  }

  release(T: number): void {
    for (const t of this.olds.filter(t => t <= T)) this.events.push([t, 'old'])
    this.olds = this.olds.filter(t => t > T)
    const now = this.pending.filter(e => e[0] <= T).sort((a, b) => a[0] - b[0])
    if (now.length) {
      const every: Array<[number, string]> = [...this.raw, ...this.pending.map(e => [e[0], e[1]] as [number, string])]
      const keep: Array<[number, string]> = []
      for (const e of now) {
        if (e[1] === 'dissolve') {
          const lo = e[2] - 60, hi = e[3] + 60, et = e[0], iso = P.dissIsoMs
          if (every.some(x => x[1] !== 'dissolve' && lo <= x[0] && x[0] <= hi)) { this.stat('diss-in-cut'); continue }
          if (every.some(x => !(x[1] === 'dissolve' && x[0] === et) && Math.abs(x[0] - et) < iso)) { this.stat('diss-near'); continue }
        }
        keep.push([e[0], e[1]])
      }
      this.raw.push(...now.map(e => [e[0], e[1]] as [number, string]))
      if (this.raw.length) { const last = this.raw[this.raw.length - 1][0]; this.raw = this.raw.filter(x => !(last - x[0] > 5000)) }
      this.pending = this.pending.filter(e => e[0] > T)
      for (const [t, kind] of keep) {
        if (this.own.length && t - this.own[this.own.length - 1][0] < P.gapMs) {
          const l = this.own[this.own.length - 1]
          if (kind === 'cut' && (l[1] === 'black' || l[1] === 'dissolve') && !l[2] && (this.own.length < 2 || t - this.own[this.own.length - 2][0] >= P.gapMs)) {
            this.own[this.own.length - 1] = [t, kind, false]
          }
          continue
        }
        this.own.push([t, kind, false])
      }
    }
    for (const e of this.own) {
      if (!e[2] && e[0] <= T - P.gateLagMs) {
        e[2] = true
        const why = this.refuse(e[0], e[1])
        if (why) { this.stat(why); continue }
        this.events.push([e[0], e[1]])
        this.fresh.push(e[0])
        this.added.push(e[0])
        this.stat('add-' + e[1])
      }
    }
    if (this.own.length) { const last = this.own[this.own.length - 1][0]; this.own = this.own.filter(x => !(x[2] && last - x[0] > 5000)) }
    if (this.added.length) { const last = this.added[this.added.length - 1]; this.added = this.added.filter(x => !(last - x > 5000)) }
  }

  nearest(t: number): number | null {
    if (!this.rows.length) return null
    let bi = 0
    for (let k = 0; k < this.rows.length; k++) if (Math.abs(this.rows[k].t - t) < Math.abs(this.rows[bi].t - t)) bi = k
    return bi
  }

  peak(t: number): number | null {
    const c = this.nearest(t)
    if (c == null) return null
    let b = c
    for (let k = Math.max(0, c - 4); k < Math.min(this.rows.length, c + 5); k++) if (Math.abs(this.rows[k].t - t) <= 60 && this.rows[k].ss1 > this.rows[b].ss1) b = k
    return b
  }

  around(k: number, a: number, b: number): Row[] {
    const tk = this.rows[k].t
    return this.rows.filter(r => a <= Math.abs(r.t - tk) && Math.abs(r.t - tk) <= b)
  }

  busyness(k: number): number {
    const w = this.around(k, 60, 250)
    return w.length ? w.reduce((s, r) => s + r.ss1, 0) / w.length : 0
  }

  whip(k: number): boolean {
    const tk = this.rows[k].t
    const ref = this.rows.filter(r => tk - r.t >= 400 && tk - r.t <= 1500 && r.lm >= 5).map(r => r.sh).sort((a, b) => a - b)
    if (!ref.length) return false
    const near = this.around(k, 0, 120).map(r => r.sh)
    const blur = (near.length ? Math.min(...near) : this.rows[k].sh) < P.whipSh * Math.max(0.01, ref[Math.trunc(ref.length / 2)])
    const pan = this.around(k, 60, 300).filter(r => r.g0 > 0)
    const slid = pan.filter(r => r.gfit < P.whipFit * r.g0 && Math.abs(r.gdx) + Math.abs(r.gdy) >= 2).length
    return blur && this.busyness(k) >= P.whipAct && pan.length > 0 && slid >= 0.5 * pan.length
  }

  insetStill(r: Row): boolean { return popcount(r.stm & r.str & 0x00ffff00) >= P.insetN }

  hard(t: number): boolean {
    const k = this.peak(t)
    if (k == null) return false
    return this.rows[k].ss1 >= P.hardSS && this.rows[k].sret >= P.hardRet
  }

  refuse(t: number, kind: string): string | null {
    if (this.bases.some(b => Math.abs(b - t) <= P.baseMs)) return 'base-has'
    const k = this.peak(t)
    if (k == null) return 'no-rows'
    if (kind === 'cut') {
      if (this.busyness(k) > P.busy) return 'busy'
      if (this.rows[k].ss1 < P.minSS) return 'weak'
      if (this.whip(k)) return 'whip'
      if (this.insetStill(this.rows[k])) return 'inset'
    } else if (kind === 'dissolve') {
      if (Math.max(0, ...this.around(k, 0, 300).map(r => r.ss1)) < P.dissSS) return 'flat-dissolve'
      const c = this.nearest(t)
      if (c != null) for (let q = Math.max(0, c - 3); q < Math.min(this.rows.length, c + 4); q++) if (this.insetStill(this.rows[q])) return 'inset'
      if (this.zoomed(t)) return 'zoom'
    }
    const near = [...this.bases.filter(b => Math.abs(b - t) < P.doubleMs), ...this.added.filter(a => Math.abs(a - t) < P.doubleMs)]
    if (near.length) {
      const ok = kind === 'cut' && this.hard(t) && near.every(x => this.hard(x) && Math.abs(x - t) >= P.hardGapMs)
      if (!ok) return 'double'
    }
    return null
  }

  zoomed(t: number): boolean {
    if (!this.ring.length) return false
    let B = this.ring[0], A = this.ring[0]
    for (const r of this.ring) { if (Math.abs(r[0] - (t - 400)) < Math.abs(B[0] - (t - 400))) B = r; if (Math.abs(r[0] - (t + 400)) < Math.abs(A[0] - (t + 400))) A = r }
    if (!(Math.abs(B[0] - (t - 400)) < 150 && Math.abs(A[0] - (t + 400)) < 150)) return false
    return Math.max(zoomFit(A[1], B[1]), zoomFit(B[1], A[1])) >= P.zoomMatch
  }

  finish(): void {
    const last = this.n - 1
    if (last >= 1) {
      for (let j = Math.max(1, this.base); j <= last; j++) if (this.has(j)) this.settleReturn(j, last)
      while (this.decidedHard <= last) { this.decideHard(this.decidedHard); this.decidedHard++ }
      while (this.decidedDiss <= last) { this.decideDiss(this.decidedDiss, false); this.decidedDiss++ }
    }
    this.flushDiss()
    this.release(Infinity)
  }
}

/** How well B is A zoomed (0.6–1×) and slid: the best correlation (CutFinder3.zoomFit) */
export function zoomFit(A: Float64Array, B: Float64Array): number {
  const ZX: number[] = [], ZY: number[] = []
  for (let x = 2; x < W - 2; x += 2) ZX.push(x)
  for (let y = 2; y < H - 2; y += 2) ZY.push(y)
  const q: number[] = []
  for (const y of ZY) for (const x of ZX) q.push(B[y * W + x])
  const n = q.length
  const mq = q.reduce((a, b) => a + b, 0) / n
  const qc = q.map(v => v - mq)
  const sq = qc.reduce((a, v) => a + v * v, 0)
  if (sq < n * 9) return -1
  let top = -1
  for (const s of [1.0, 0.9, 0.8, 0.7, 0.6]) {
    for (let oy = 0; oy <= Math.trunc(H * (1 - s)); oy += 2) for (let ox = 0; ox <= Math.trunc(W * (1 - s)); ox += 2) {
      const pv: number[] = []
      for (const yy of ZY) for (const xx of ZX) {
        const x = Math.min(W - 1.001, Math.max(0, ox + s * xx)), y = Math.min(H - 1.001, Math.max(0, oy + s * yy))
        const x0 = Math.trunc(x), y0 = Math.trunc(y), fx = x - x0, fy = y - y0
        pv.push(A[y0 * W + x0] * (1 - fx) * (1 - fy) + A[y0 * W + x0 + 1] * fx * (1 - fy) + A[(y0 + 1) * W + x0] * (1 - fx) * fy + A[(y0 + 1) * W + x0 + 1] * fx * fy)
      }
      const mp = pv.reduce((a, b) => a + b, 0) / n
      let sp = 0, cr = 0
      for (let k = 0; k < n; k++) { const pc = pv[k] - mp; sp += pc * pc; cr += pc * qc[k] }
      if (sp < n * 9) continue
      top = Math.max(top, cr / Math.sqrt(sp * sq))
    }
  }
  return top
}
