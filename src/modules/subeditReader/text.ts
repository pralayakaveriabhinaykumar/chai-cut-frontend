/**
 * Sub-edit's reader on the device, stage 5: text on screen (backend subedit_reader/text.py), which runs RapidOCR
 * 1.4.4 (PaddleOCR PP-OCRv4 text finder and reader) with det_limit_side_len=960, det_limit_type="max", use_cls=False.
 * RapidOCR's own steps are ported here, OpenCV and pyclipper parts included: the finder's map thresholded and
 * dilated, contours (outer and hole borders), minimum-area rectangles, the box score, Clipper's rounded offset
 * ("unclip"), the boxes ordered top to bottom, each cut out straight (perspective warp, bicubic), read in batches
 * of 6 and decoded (CTC). The letter list is the reader model's own (shipped beside it: the browser can't read the
 * model's metadata). Each line kept as text.py keeps it.
 */
import type { Runner, Tensor } from './faces'
import { resize } from './resize'
import type { Face, Pixels } from './tracker'

const r4 = (v: number) => Math.floor(v * 10000 + 0.5) / 10000
const SURE = 0.6, BIG_FACE = 0.08
const THRESH = 0.3, BOX_THRESH = 0.5, UNCLIP = 1.6, MIN_SIZE = 3, LIMIT = 960, TEXT_SCORE = 0.5
const REC_H = 48, REC_W = 320, BATCH = 6

/** Python's round(): halves to even */
function pyRound(x: number): number {
  const f = Math.floor(x), d = x - f
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1
}

/** False when a big sure face is in the frame (the planner leaves that frame's text out) */
export function worthReading(faces: Face[]): boolean {
  return !faces.some(f => f.conf >= SURE && f.box[3] >= BIG_FACE)
}

// ── The finder's input ──────────────────────────────────────────────────────────

export function detInput(p: Pixels): Tensor {
  const h = p.height, w = p.width
  const ratio = Math.max(h, w) > LIMIT ? LIMIT / (h > w ? h : w) : 1
  const rh = pyRound(Math.trunc(h * ratio) / 32) * 32, rw = pyRound(Math.trunc(w * ratio) / 32) * 32
  const img = resize(p.data, w, h, 3, rw, rh, 'linear')
  const data = new Float32Array(3 * rh * rw)
  const scale = Math.fround(1 / 255)
  for (let i = 0; i < rh * rw; i++) for (let c = 0; c < 3; c++) data[c * rh * rw + i] = Math.fround((Math.fround(img[i * 3 + c] * scale) - 0.5) / 0.5)
  return { data, dims: [1, 3, rh, rw] }
}

// ── Geometry (OpenCV's minAreaRect / boxPoints, findContours, fillPoly; Clipper's offset) ────────────────

type Pt = [number, number]

function hull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (p.length < 3) return p
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: Pt[] = [], upper: Pt[] = []
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q) }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q) }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}

/** The minimum-area rectangle round points: its four corners and its shorter side */
export function minAreaRect(points: Pt[]): { corners: Pt[]; side: number } {
  const h = hull(points)
  if (h.length === 1) return { corners: [h[0], h[0], h[0], h[0]], side: 0 }
  if (h.length === 2) {
    const len = Math.hypot(h[1][0] - h[0][0], h[1][1] - h[0][1])
    return { corners: [h[0], h[1], h[1], h[0]], side: Math.min(len, 0) }
  }
  let best = { area: Infinity, corners: [] as Pt[], side: 0 }
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len === 0) continue
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
    for (const q of h) {
      const u = q[0] * ux + q[1] * uy, v = -q[0] * uy + q[1] * ux
      minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v)
    }
    const area = (maxU - minU) * (maxV - minV)
    if (area < best.area - 1e-9) {
      const at = (u: number, v: number): Pt => [Math.fround(u * ux - v * uy), Math.fround(u * uy + v * ux)]
      best = { area, corners: [at(minU, minV), at(maxU, minV), at(maxU, maxV), at(minU, maxV)], side: Math.min(maxU - minU, maxV - minV) }
    }
  }
  return { corners: best.corners, side: best.side }
}

/** RapidOCR's get_mini_boxes: the rectangle's corners ordered top-left, top-right, bottom-right, bottom-left */
function miniBox(points: Pt[]): { box: Pt[]; side: number } {
  const { corners, side } = minAreaRect(points)
  const p = [...corners].sort((a, b) => a[0] - b[0])
  const [i1, i4] = p[1][1] > p[0][1] ? [0, 1] : [1, 0]
  const [i2, i3] = p[3][1] > p[2][1] ? [2, 3] : [3, 2]
  return { box: [p[i1], p[i2], p[i3], p[i4]], side }
}

/** Borders of the 1-regions as findContours(RETR_LIST) finds them: each outer border (8-connected regions) and
 * each hole border (0-regions not reaching the picture's edge), as point sets (only their hull is used) */
function contours(bin: Uint8Array, w: number, h: number): Pt[][] {
  const out: Pt[][] = []
  const label = new Int32Array(w * h).fill(-1)
  const stack: number[] = []
  for (let s = 0; s < w * h; s++) {
    if (!bin[s] || label[s] >= 0) continue
    const pts: Pt[] = []
    label[s] = 1
    stack.push(s)
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w
      let edge = false
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue
        const xx = x + dx, yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) { edge = true; continue }
        const j = yy * w + xx
        if (!bin[j]) { if (!dx || !dy) edge = true; continue }
        if (label[j] < 0) { label[j] = 1; stack.push(j) }
      }
      if (edge) pts.push([x, y])
    }
    out.push(pts)
  }
  // Holes: 0-pixels (4-connected) not joined to the edge; their border = the 1-pixels next to them
  const outside = new Uint8Array(w * h)
  const fill = (s: number) => {
    stack.push(s); outside[s] = 1
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        if (!bin[j] && !outside[j]) { outside[j] = 1; stack.push(j) }
      }
    }
  }
  for (let x = 0; x < w; x++) { if (!bin[x] && !outside[x]) fill(x); const b = (h - 1) * w + x; if (!bin[b] && !outside[b]) fill(b) }
  for (let y = 0; y < h; y++) { const a = y * w; if (!bin[a] && !outside[a]) fill(a); const b = y * w + w - 1; if (!bin[b] && !outside[b]) fill(b) }
  const seen = new Uint8Array(w * h)
  for (let s = 0; s < w * h; s++) {
    if (bin[s] || outside[s] || seen[s]) continue
    const ring = new Set<number>()
    stack.push(s); seen[s] = 1
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        if (bin[j]) ring.add(j)
        else if ((!dx || !dy) && !seen[j] && !outside[j]) { seen[j] = 1; stack.push(j) }
      }
    }
    out.push([...ring].map(j => [j % w, Math.trunc(j / w)] as Pt))
  }
  return out
}

/** The mean of the map inside a convex quadrilateral (RapidOCR box_score_fast: fillPoly on whole pixels) */
function boxScore(pred: Float32Array, w: number, h: number, box: Pt[]): number {
  const xmin = Math.min(w - 1, Math.max(0, Math.floor(Math.min(...box.map(p => p[0])))))
  const xmax = Math.min(w - 1, Math.max(0, Math.ceil(Math.max(...box.map(p => p[0])))))
  const ymin = Math.min(h - 1, Math.max(0, Math.floor(Math.min(...box.map(p => p[1])))))
  const ymax = Math.min(h - 1, Math.max(0, Math.ceil(Math.max(...box.map(p => p[1])))))
  const poly = box.map(p => [Math.trunc(p[0] - xmin), Math.trunc(p[1] - ymin)] as Pt)
  let s = 0, n = 0
  for (let y = 0; y <= ymax - ymin; y++) {
    // the polygon's span on this row (edges included)
    let lo = Infinity, hi = -Infinity
    for (let k = 0; k < 4; k++) {
      const a = poly[k], b = poly[(k + 1) % 4]
      if ((a[1] <= y && b[1] >= y) || (b[1] <= y && a[1] >= y)) {
        if (a[1] === b[1]) { lo = Math.min(lo, a[0], b[0]); hi = Math.max(hi, a[0], b[0]) }
        else { const x = a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]); lo = Math.min(lo, x); hi = Math.max(hi, x) }
      }
    }
    if (lo > hi) continue
    for (let x = Math.max(0, Math.round(lo)); x <= Math.min(xmax - xmin, Math.round(hi)); x++) { s += pred[(y + ymin) * w + x + xmin]; n++ }
  }
  return n ? s / n : 0
}

/** pyclipper's PyclipperOffset (JT_ROUND, closed, arc tolerance 0.25): the box (whole pixels, truncated) grown by
 * `delta`, as Clipper 6 makes it (the union after it only cleans the outline; the hull is what's used) */
function clipperOffset(box: Pt[], delta: number): Pt[] {
  let src: Pt[] = box.map(p => [Math.trunc(p[0]), Math.trunc(p[1])])
  src = src.filter((p, i) => i === 0 || p[0] !== src[i - 1][0] || p[1] !== src[i - 1][1])
  if (src.length > 1 && src[0][0] === src[src.length - 1][0] && src[0][1] === src[src.length - 1][1]) src.pop()
  if (src.length < 3) return src
  let area = 0
  for (let i = 0, j = src.length - 1; i < src.length; j = i++) area += (src[j][0] + src[i][0]) * (src[j][1] - src[i][1])
  if (-area * 0.5 < 0) src.reverse()               // Clipper's Orientation(): area ≥ 0
  const round = (v: number) => (v < 0 ? Math.trunc(v - 0.5) : Math.trunc(v + 0.5))
  const n = src.length
  const normals: Pt[] = src.map((p, j) => {
    const q = src[(j + 1) % n]
    const dx = q[0] - p[0], dy = q[1] - p[1], f = 1 / Math.sqrt(dx * dx + dy * dy)
    return [dy * f, -dx * f]
  })
  const y = 0.25 > Math.abs(delta) * 0.25 ? Math.abs(delta) * 0.25 : 0.25
  let steps = Math.PI / Math.acos(1 - y / Math.abs(delta))
  if (steps > Math.abs(delta) * Math.PI) steps = Math.abs(delta) * Math.PI
  const sin = Math.sin((2 * Math.PI) / steps), cos = Math.cos((2 * Math.PI) / steps), perRad = steps / (2 * Math.PI)
  const out: Pt[] = []
  for (let j = 0, k = n - 1; j < n; k = j++) {
    const nk = normals[k], nj = normals[j], p = src[j]
    let sinA = nk[0] * nj[1] - nj[0] * nk[1]
    const cosA = nk[0] * nj[0] + nj[1] * nk[1]
    if (Math.abs(sinA * delta) < 1) {
      if (cosA > 0) { out.push([round(p[0] + nk[0] * delta), round(p[1] + nk[1] * delta)]); continue }
    } else sinA = Math.max(-1, Math.min(1, sinA))
    if (sinA * delta < 0) {
      out.push([round(p[0] + nk[0] * delta), round(p[1] + nk[1] * delta)], p, [round(p[0] + nj[0] * delta), round(p[1] + nj[1] * delta)])
      continue
    }
    const a = Math.atan2(sinA, cosA)
    const st = Math.max(round(perRad * Math.abs(a)), 1)
    let X = nk[0], Y = nk[1]
    for (let i = 0; i < st; i++) {
      out.push([round(p[0] + X * delta), round(p[1] + Y * delta)])
      const X2 = X
      X = X * cos - sin * Y
      Y = X2 * sin + Y * cos
    }
    out.push([round(p[0] + nj[0] * delta), round(p[1] + nj[1] * delta)])
  }
  return out
}

/** The finder's answer (its map, the picture's size) → text boxes on the picture, ordered as RapidOCR orders them */
export function findBoxes(pred: Float32Array, mh: number, mw: number, H: number, W: number): Pt[][] {
  const seg = new Uint8Array(mh * mw)
  for (let i = 0; i < seg.length; i++) seg[i] = pred[i] > THRESH ? 1 : 0
  // dilate with a 2 × 2 kernel (anchor at its middle: each pixel takes the most of itself, left, above, above-left)
  const bin = new Uint8Array(mh * mw)
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
    bin[y * mw + x] = seg[y * mw + x] | (x > 0 ? seg[y * mw + x - 1] : 0) | (y > 0 ? seg[(y - 1) * mw + x] : 0) | (x > 0 && y > 0 ? seg[(y - 1) * mw + x - 1] : 0)
  }
  const boxes: Pt[][] = []
  for (const c of contours(bin, mw, mh).slice(0, 1000)) {
    const m = miniBox(c)
    if (m.side < MIN_SIZE) continue
    if (BOX_THRESH > boxScore(pred, mw, mh, m.box)) continue
    // unclip: grown by area × 1.6 / perimeter (shapely on the float corners)
    let area = 0, len = 0
    for (let i = 0; i < 4; i++) {
      const a = m.box[i], b = m.box[(i + 1) % 4]
      area += a[0] * b[1] - b[0] * a[1]
      len += Math.hypot(b[0] - a[0], b[1] - a[1])
    }
    const grown = miniBox(clipperOffset(m.box, (Math.abs(area / 2) * UNCLIP) / len))
    if (grown.side < MIN_SIZE + 2) continue
    boxes.push(grown.box.map(p => [Math.min(W, Math.max(0, pyRound((p[0] / mw) * W))), Math.min(H, Math.max(0, pyRound((p[1] / mh) * H)))] as Pt))
  }
  // filter_tag_det_res: corners ordered clockwise, clipped to whole pixels inside, tiny boxes dropped
  const kept: Pt[][] = []
  for (const box of boxes) {
    const xs = [...box].sort((a, b) => a[0] - b[0])
    const left = xs.slice(0, 2).sort((a, b) => a[1] - b[1]), right = xs.slice(2).sort((a, b) => a[1] - b[1])
    const ordered = [left[0], right[0], right[1], left[1]].map(p => [Math.trunc(Math.min(Math.max(p[0], 0), W - 1)), Math.trunc(Math.min(Math.max(p[1], 0), H - 1))] as Pt)
    const rw = Math.trunc(Math.hypot(ordered[0][0] - ordered[1][0], ordered[0][1] - ordered[1][1]))
    const rh = Math.trunc(Math.hypot(ordered[0][0] - ordered[3][0], ordered[0][1] - ordered[3][1]))
    if (rw <= 3 || rh <= 3) continue
    kept.push(ordered)
  }
  // sorted_boxes: top to bottom, then left to right within 10 px
  const s = [...kept].sort((a, b) => a[0][1] - b[0][1] || a[0][0] - b[0][0])
  for (let i = 0; i < s.length - 1; i++) for (let j = i; j >= 0; j--) {
    if (Math.abs(s[j + 1][0][1] - s[j][0][1]) < 10 && s[j + 1][0][0] < s[j][0][0]) { const t = s[j]; s[j] = s[j + 1]; s[j + 1] = t } else break
  }
  return s
}

/** One box cut out straight: perspective warp to its own width × height (bicubic, edges repeated), stood up
 * when tall (np.rot90) — RapidOCR get_rotate_crop_image */
export function cropBox(p: Pixels, box: Pt[]): { data: Uint8Array; w: number; h: number } {
  const d = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const cw = Math.trunc(Math.max(d(box[0], box[1]), d(box[2], box[3]))), ch = Math.trunc(Math.max(d(box[0], box[3]), d(box[1], box[2])))
  const M = perspective(box, [[0, 0], [cw, 0], [cw, ch], [0, ch]])
  const iM = invert3(M)
  const out = new Uint8Array(Math.max(0, cw * ch * 3))
  const cub = (x: number) => { const a = -0.75, t = Math.abs(x); return t <= 1 ? ((a + 2) * t - (a + 3)) * t * t + 1 : t < 2 ? ((a * t - 5 * a) * t + 8 * a) * t - 4 * a : 0 }
  const at = (x: number, y: number, c: number) => p.data[(Math.min(p.height - 1, Math.max(0, y)) * p.width + Math.min(p.width - 1, Math.max(0, x))) * 3 + c]
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const W = iM[6] * x + iM[7] * y + iM[8]
    const fx = W ? (iM[0] * x + iM[1] * y + iM[2]) / W : 0, fy = W ? (iM[3] * x + iM[4] * y + iM[5]) / W : 0
    // OpenCV: the position in 1/32 steps, weights from its 15-bit table
    const X = Math.round(fx * 32), Y = Math.round(fy * 32)
    const sx = X >> 5, sy = Y >> 5, ax = (X & 31) / 32, ay = (Y & 31) / 32
    const wx = [cub(ax + 1), cub(ax), cub(1 - ax), cub(2 - ax)], wy = [cub(ay + 1), cub(ay), cub(1 - ay), cub(2 - ay)]
    for (let c = 0; c < 3; c++) {
      let v = 0
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) v += wy[j] * wx[i] * at(sx - 1 + i, sy - 1 + j, c)
      out[(y * cw + x) * 3 + c] = Math.min(255, Math.max(0, Math.round(v)))
    }
  }
  if (cw > 0 && ch / cw >= 1.5) {
    // np.rot90: a quarter turn anticlockwise
    const r = new Uint8Array(out.length)
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) for (let c = 0; c < 3; c++) r[((cw - 1 - x) * ch + y) * 3 + c] = out[(y * cw + x) * 3 + c]
    return { data: r, w: ch, h: cw }
  }
  return { data: out, w: cw, h: ch }
}

function perspective(src: Pt[], dst: Pt[]): number[] {
  // solve for the 8 unknowns of the 3 × 3 homography (h22 = 1)
  const A: number[][] = [], b: number[] = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v)
  }
  const n = 8
  for (let c = 0; c < n; c++) {
    let piv = c
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r
    ;[A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]]
    for (let r = 0; r < n; r++) {
      if (r === c || !A[c][c]) continue
      const f = A[r][c] / A[c][c]
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k]
      b[r] -= f * b[c]
    }
  }
  const h = b.map((v, i) => v / A[i][i])
  return [...h, 1]
}

function invert3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const det = a * A + b * B + c * C
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det]
}

/** A batch of crops as the reader's input: 48 tall, as wide as the widest's shape, BGR, (x/255 − 0.5)/0.5, padded 0 */
export function recBatch(crops: Array<{ data: Uint8Array; w: number; h: number }>, maxRatio: number): Tensor {
  const width = Math.trunc(REC_H * maxRatio)
  const data = new Float32Array(crops.length * 3 * REC_H * width)
  crops.forEach((c, n) => {
    const ratio = c.w / c.h
    const rw = Math.ceil(REC_H * ratio) > width ? width : Math.ceil(REC_H * ratio)
    const img = resize(c.data, c.w, c.h, 3, rw, REC_H, 'linear')
    for (let y = 0; y < REC_H; y++) for (let x = 0; x < rw; x++) for (let ch = 0; ch < 3; ch++) {
      const v = Math.fround(Math.fround(Math.fround(img[(y * rw + x) * 3 + ch]) / 255) - 0.5)
      data[((n * 3 + ch) * REC_H + y) * width + x] = Math.fround(v / 0.5)
    }
  })
  return { data, dims: [crops.length, 3, REC_H, width] }
}

/** CTC: the most likely letter at each step, repeats and blanks dropped; its confidence the mean of their chances */
export function ctcDecode(preds: Tensor, chars: string[]): Array<[string, number]> {
  const [n, T, C] = preds.dims
  const out: Array<[string, number]> = []
  for (let b = 0; b < n; b++) {
    let text = '', sum = 0, count = 0, prev = -1
    for (let t = 0; t < T; t++) {
      let best = 0, p = -Infinity
      for (let c = 0; c < C; c++) { const v = preds.data[(b * T + t) * C + c]; if (v > p) { p = v; best = c } }
      if (best !== 0 && best !== prev) { text += chars[best] ?? ''; sum += p; count++ }
      prev = best
    }
    out.push([text, count ? sum / count : 0])
  }
  return out
}

/** The full letter list as RapidOCR builds it: 'blank' first, the model's own letters, then a space */
export function recCharacters(modelChars: string[]): string[] {
  return ['blank', ...modelChars, ' ']
}

export class TextReader {
  constructor(private det: Runner, private rec: Runner, private chars: string[]) {}

  /** The text lines on a frame as text.py keeps them: boxes [x, y, w, h, confidence] (fractions) and their words */
  async read(p: Pixels): Promise<[number[][], string[]]> {
    const x = detInput(p)
    const pred = Object.values(await this.det.run({ x }))[0]
    const boxes = findBoxes(pred.data, pred.dims[2], pred.dims[3], p.height, p.width)
    if (!boxes.length) return [[], []]
    const crops = boxes.map(b => cropBox(p, b))
    // batches of 6 by shape (narrowest first), each as wide as its widest
    const ratios = crops.map(c => c.w / c.h)
    const order = ratios.map((_, i) => i).sort((a, b) => ratios[a] - ratios[b] || a - b)
    const res: Array<[string, number]> = new Array(crops.length).fill(['', 0])
    for (let beg = 0; beg < order.length; beg += BATCH) {
      const ids = order.slice(beg, beg + BATCH)
      const maxRatio = Math.max(REC_W / REC_H, ...ids.map(i => crops[i].w / crops[i].h))
      const out = Object.values(await this.rec.run({ x: recBatch(ids.map(i => crops[i]), maxRatio) }))[0]
      ctcDecode(out, this.chars).forEach((r, k) => { res[ids[k]] = r })
    }
    const W = p.width, H = p.height
    const tx: number[][] = [], ts: string[] = []
    boxes.forEach((q, i) => {
      const [words, conf] = res[i]
      if (conf < TEXT_SCORE || conf < 0.5 || words.length < 2) return
      const x0 = Math.max(0, Math.min(...q.map(v => v[0]))), y0 = Math.max(0, Math.min(...q.map(v => v[1])))
      const x1 = Math.min(W, Math.max(...q.map(v => v[0]))), y1 = Math.min(H, Math.max(...q.map(v => v[1])))
      if (x1 <= x0 || y1 <= y0) return
      tx.push([r4(x0 / W), r4(y0 / H), r4((x1 - x0) / W), r4((y1 - y0) / H), r4(conf)])
      ts.push(words)
    })
    return [tx, ts]
  }
}
