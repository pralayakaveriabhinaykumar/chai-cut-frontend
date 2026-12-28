/**
 * Sub-edit's reader on the device, stage 3: what's in one frame (backend subedit_reader/faces.py): faces (YuNet),
 * how sharp each is, Vision's box shape, which faces Vision would keep (calibrate), and who each is (SFace).
 *
 * On the server OpenCV runs YuNet and SFace for the reader (FaceDetectorYN, FaceRecognizerSF); here onnxruntime-web
 * runs the same files and the parts OpenCV adds are done in code the way OpenCV does them: the picture padded to
 * 32s, the three strides' outputs decoded into rows, the overlap filter on whole-pixel boxes (NMSBoxes); and for
 * SFace the face lined up on its five points (OpenCV's similarity fit to its 112 × 112 template, then a
 * fixed-point bilinear warp). Checked in the lab against OpenCV's own rows and lined-up faces (stage 3).
 */
import type { Box, Face, Pixels, React } from './tracker'

/** A model run (onnxruntime-web in the browser, onnxruntime in the lab's checks) */
export interface Tensor { data: Float32Array; dims: number[] }
export interface Runner { run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>> }

export const FACE_FLOOR = 0.3       // YuNet's score floor
const NMS = 0.3
const TOP_K = 5000
export const DARK = 60
const DARK_GAMMA = 0.5
/** np.array([255·(i/255)^0.5], dtype=uint8): truncated, as numpy casts */
const DARK_LUT = Uint8Array.from({ length: 256 }, (_, i) => Math.trunc(255 * Math.pow(i / 255, DARK_GAMMA)))

export function brighten(p: Pixels): Pixels {
  const out = new Uint8Array(p.data.length)
  for (let i = 0; i < out.length; i++) out[i] = DARK_LUT[p.data[i]]
  return { data: out, width: p.width, height: p.height }
}

/** Brightness per pixel (0.114 B + 0.587 G + 0.299 R), as floats */
export function lumaOf(p: Pixels): Float64Array {
  const n = p.width * p.height
  const out = new Float64Array(n)
  for (let i = 0, j = 0; i < n; i++, j += 3) out[i] = 0.114 * p.data[j] + 0.587 * p.data[j + 1] + 0.299 * p.data[j + 2]
  return out
}

/** OpenCV's INTER_AREA shrink weights for one direction: each output's source pixels and their shares */
function areaTaps(src: number, dst: number): Array<Array<[number, number]>> {
  const scale = src / dst
  const out: Array<Array<[number, number]>> = []
  for (let i = 0; i < dst; i++) {
    const a = i * scale, b = a + scale
    const taps: Array<[number, number]> = []
    for (let k = Math.floor(a); k < Math.ceil(b) && k < src; k++) {
      const w = Math.min(b, k + 1) - Math.max(a, k)
      if (w > 1e-9) taps.push([k, w / scale])
    }
    out.push(taps)
  }
  return out
}

/** The frame's mean brightness from a quarter-size copy (faces.py mean_luma: cv2.resize INTER_AREA, then the mean) */
export function meanLuma(p: Pixels): number {
  const w = Math.max(1, Math.trunc(p.width / 4)), h = Math.max(1, Math.trunc(p.height / 4))
  const xt = areaTaps(p.width, w), yt = areaTaps(p.height, h)
  const sum = [0, 0, 0]
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const acc = [0, 0, 0]
      for (const [y, wy] of yt[j]) for (const [x, wx] of xt[i]) {
        const o = (y * p.width + x) * 3, k = wy * wx
        acc[0] += k * p.data[o]; acc[1] += k * p.data[o + 1]; acc[2] += k * p.data[o + 2]
      }
      // (the shrunk copy is 8-bit, as OpenCV's: each value rounded)
      sum[0] += Math.round(acc[0]); sum[1] += Math.round(acc[1]); sum[2] += Math.round(acc[2])
    }
  }
  const n = w * h
  return 0.114 * (sum[0] / n) + 0.587 * (sum[1] / n) + 0.299 * (sum[2] / n)
}

/** How sharp a face is: the variance of its brightness edges over a 40 × 40 grid (faces.py sharpness) */
export function sharpness(luma: Float64Array, W: number, H: number, box: Box): number | null {
  const x0 = Math.trunc(box[0] * W), y0 = Math.trunc(box[1] * H)
  const bw = Math.trunc(box[2] * W), bh = Math.trunc(box[3] * H)
  if (!(bw >= 12 && bh >= 12 && x0 >= 1 && y0 >= 1 && x0 + bw < W - 1 && y0 + bh < H - 1)) return null
  const n = 40
  const sx = Math.max(1, Math.trunc(bw / n)), sy = Math.max(1, Math.trunc(bh / n))
  const ys: number[] = [], xs: number[] = []
  for (let y = y0 + sy; y < y0 + bh - sy; y += sy) ys.push(y)
  for (let x = x0 + sx; x < x0 + bw - sx; x += sx) xs.push(x)
  if (ys.length * xs.length <= 20) return null
  let sum = 0, sq = 0, cnt = 0
  for (const y of ys) for (const x of xs) {
    const v = 4 * luma[y * W + x] - luma[y * W + x - sx] - luma[y * W + x + sx] - luma[(y - sy) * W + x] - luma[(y + sy) * W + x]
    sum += v; sq += v * v; cnt++
  }
  const m = sum / cnt
  return Math.max(0, sq / cnt - m * m)
}

// Apple's face box from YuNet's (faces.py to_apple_box, fitted by tools/fit_face_box.py)
const TO_APPLE_DX = [0.074608, -0.014158, -0.049502, -0.831259, 0.989651, -0.244181, 0.150361, -0.027668, 0.081143, 0.057389, 0.027256, -0.066108, 0.247343, -0.110431]
const TO_APPLE_DY = [0.112195, -0.035181, 0.047135, -0.202911, 0.251177, -0.55851, 0.265547, 0.359718, -0.287231, 0.112372, 0.14526, 0.400416, -0.102593, -0.411255]
const TO_APPLE_SIDE = [0.258195, 0.346964, 0.408257, -1.278276, 0.446341, -0.892389, 1.027004, -1.533314, -0.642191, -0.072344, 1.063818, 1.174513, 0.519287, -1.822495]
const TO_APPLE_MEDIAN = [-0.035495, 0.070177, 1.097024, 0.829303]

export function toAppleBox(row: Float32Array, W: number, H: number): Box {
  const x = row[0], y = row[1], bw = row[2], bh = row[3]
  const cx = x + bw / 2, cy = y + bh / 2
  const px: number[] = [], py: number[] = []
  for (let k = 0; k < 5; k++) { px.push((row[4 + 2 * k] - cx) / bw); py.push((row[5 + 2 * k] - cy) / bw) }
  const eye = Math.hypot(px[1] - px[0], py[1] - py[0])
  const em = Math.hypot((px[3] + px[4]) / 2 - (px[0] + px[1]) / 2, (py[3] + py[4]) / 2 - (py[0] + py[1]) / 2)
  const f = [1, bh / bw, ...px, ...py, eye, em]
  let dx = 0, dy = 0, side = 0
  for (let i = 0; i < f.length; i++) { dx += TO_APPLE_DX[i] * f[i]; dy += TO_APPLE_DY[i] * f[i]; side += TO_APPLE_SIDE[i] * f[i] }
  let nx: number, ny: number, nw: number, nh: number
  if ([dx, dy, side].every(Number.isFinite) && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && side > 0.6 && side < 1.6) {
    nx = cx + dx * bw; ny = cy + dy * bw; nw = side * bw; nh = side * bw
  } else {
    const [mx, my, mw, mh] = TO_APPLE_MEDIAN
    nx = cx + mx * bw; ny = cy + my * bh; nw = mw * bw; nh = mh * bh
  }
  const x0 = Math.max(0, nx - nw / 2), y0 = Math.max(0, ny - nh / 2)
  const x1 = Math.min(W, nx + nw / 2), y1 = Math.min(H, ny + nh / 2)
  return [x0 / W, y0 / H, Math.max(0, x1 - x0) / W, Math.max(0, y1 - y0) / H]
}

/** OpenCV's Rect2i overlap (whole-pixel boxes) */
function rectIou(a: number[], b: number[]): number {
  const iw = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])
  const ih = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1])
  if (iw <= 0 || ih <= 0) return 0
  const inter = iw * ih
  return inter / (a[2] * a[3] + b[2] * b[3] - inter)
}

/** YuNet's input: the BGR frame as floats, padded right and down with zeros to multiples of 32 */
export function yunetInput(p: Pixels): Tensor {
  const pw = (Math.trunc((p.width - 1) / 32) + 1) * 32, ph = (Math.trunc((p.height - 1) / 32) + 1) * 32
  const data = new Float32Array(3 * ph * pw)
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    const s = (y * p.width + x) * 3, d = y * pw + x
    data[d] = p.data[s]; data[ph * pw + d] = p.data[s + 1]; data[2 * ph * pw + d] = p.data[s + 2]
  }
  return { data, dims: [1, 3, ph, pw] }
}

/** YuNet's outputs as OpenCV's FaceDetectorYN rows (x, y, w, h, five points, score), surest first */
export function yunetRows(out: Record<string, Tensor>, padW: number, padH: number, scoreFloor = FACE_FLOOR): Float32Array[] {
  const cand: Float32Array[] = []
  for (const s of [8, 16, 32]) {
    const cols = Math.trunc(padW / s), rows = Math.trunc(padH / s)
    const cls = out[`cls_${s}`].data, obj = out[`obj_${s}`].data, bbox = out[`bbox_${s}`].data, kps = out[`kps_${s}`].data
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const idx = r * cols + c
      const cs = Math.min(1, Math.max(0, cls[idx])), os = Math.min(1, Math.max(0, obj[idx]))
      const score = Math.fround(Math.sqrt(cs * os))
      const row = new Float32Array(15)
      const cx = (c + bbox[idx * 4]) * s, cy = (r + bbox[idx * 4 + 1]) * s
      const w = Math.exp(bbox[idx * 4 + 2]) * s, h = Math.exp(bbox[idx * 4 + 3]) * s
      row[0] = cx - w / 2; row[1] = cy - h / 2; row[2] = w; row[3] = h
      for (let n = 0; n < 5; n++) { row[4 + 2 * n] = (kps[idx * 10 + 2 * n] + c) * s; row[5 + 2 * n] = (kps[idx * 10 + 2 * n + 1] + r) * s }
      row[14] = score
      cand.push(row)
    }
  }
  // NMSBoxes: over the floor, surest first (ties by order), at most TOP_K, then each kept unless it overlaps one kept
  const order = cand.map((r, i) => i).filter(i => cand[i][14] > scoreFloor)
  order.sort((a, b) => cand[b][14] - cand[a][14] || a - b)
  const rect = (r: Float32Array) => [Math.trunc(r[0]), Math.trunc(r[1]), Math.trunc(r[2]), Math.trunc(r[3])]
  const kept: number[] = []
  for (const i of order.slice(0, TOP_K)) {
    const ri = rect(cand[i])
    if (kept.every(k => rectIou(rect(cand[k]), ri) <= NMS)) kept.push(i)
  }
  return kept.map(i => cand[i])
}

const faceIou = (a: Box, b: Box) => {
  const iw = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), ih = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1])
  if (iw <= 0 || ih <= 0) return 0
  const inter = iw * ih
  return inter / Math.max(1e-9, a[2] * a[3] + b[2] * b[3] - inter)
}

/** Faces in a frame, with their sharpness (faces.py FaceReader.detect) */
export class FaceFinder {
  constructor(private yunet: Runner) {}

  async rows(p: Pixels): Promise<Float32Array[]> {
    const input = yunetInput(p)
    const out = await this.yunet.run({ input })
    return yunetRows(out, input.dims[3], input.dims[2])
  }

  /** darkRetry: a dark frame is also read brightened (the reader asks for it on its grid frames only) */
  async detect(p: Pixels, darkRetry = true): Promise<Face[]> {
    const W = p.width, H = p.height
    const frameLuma = meanLuma(p)
    const found: Array<[number, Box, Float32Array, boolean]> = []
    const passes: Array<[boolean, Pixels]> = darkRetry && frameLuma < DARK ? [[false, p], [true, brighten(p)]] : [[false, p]]
    for (const [bright, img] of passes) {
      for (const r of await this.rows(img)) {
        const x = r[0], y = r[1], w = r[2], h = r[3], score = r[14]
        const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(W, x + w), y1 = Math.min(H, y + h)
        if (x1 - x0 <= 1 || y1 - y0 <= 1) continue
        const b: Box = [x0 / W, y0 / H, (x1 - x0) / W, (y1 - y0) / H]
        if (bright && found.some(k => !k[3] && faceIou(k[1], b) > 0.3)) continue
        found.push([score, b, r, bright])
      }
    }
    const kept: typeof found = []
    for (const f of [...found].sort((a, b) => b[0] - a[0])) if (!kept.some(k => faceIou(k[1], f[1]) > 0.3)) kept.push(f)
    const faces: Face[] = []
    const luma = kept.length ? lumaOf(p) : null
    for (const [score, , row, bright] of kept) {
      const b = toAppleBox(row, W, H)
      if (b[2] * W <= 1 || b[3] * H <= 1) continue
      const x0 = Math.trunc(b[0] * W), y0 = Math.trunc(b[1] * H)
      const x1 = Math.max(x0 + 1, Math.trunc((b[0] + b[2]) * W)), y1 = Math.max(y0 + 1, Math.trunc((b[1] + b[3]) * H))
      let s = 0, n = 0
      for (let y = y0; y < Math.min(y1, H); y++) for (let x = x0; x < Math.min(x1, W); x++) { s += luma![y * W + x]; n++ }
      faces.push({ box: b, conf: score, mouth: null, eye: null, sharp: sharpness(luma!, W, H, b), attention: null, marks: row,
        react: { yw: null, sm: null, mw: null } as React, bright, frameLuma, faceLuma: n ? s / n : NaN })
    }
    return faces
  }
}

// Which of YuNet's faces Vision would see (faces.py keep_score / calibrate)
const KEEP_WEIGHTS = [-0.750611, -27.471923, 30.028491, -3.538264, -1.280096, -0.120192, 1.081495, 0.090851, -1.621468, 3.16643, 0.002754, 2.042446]
const KEEP_FLOOR = 0.1, START = 0.5, YUNET_SURE = 0.8, START_IF_YUNET_SURE = 0.3
export const SURE = 0.6

export function keepScore(f: Face): number {
  const s = f.conf
  const lh = Math.log(Math.max(f.box[3], 1e-3))
  const pts = f.mouth != null ? 1 : 0
  const sh = f.sharp != null ? Math.log1p(Math.max(f.sharp, 0)) / 10 : 0
  const x = [1, s, s * s, lh, lh * lh, pts, pts * s, f.frameLuma / 255, f.faceLuma / 255, sh, f.bright ? 1 : 0, f.sharp == null ? 1 : 0]
  let z = 0
  for (let i = 0; i < x.length; i++) z += KEEP_WEIGHTS[i] * x[i]
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))))
}

/** After the face points: faces Vision wouldn't see left out; the rest get a sure-ness on Vision's scale */
export function calibrate(faces: Face[]): Face[] {
  const kept: Face[] = []
  for (const f of faces) {
    const p = keepScore(f)
    if (p < KEEP_FLOOR) continue
    const sure = p >= START || (f.conf >= YUNET_SURE && p >= START_IF_YUNET_SURE)
    f.conf = sure ? Math.max(p, SURE) : Math.min(p, SURE - 0.01)
    kept.push(f)
  }
  return kept
}

// ── Who a face is: SFace, the face lined up as OpenCV's FaceRecognizerSF.alignCrop does ──────────────────────

const TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]]
const TEMPLATE_MEAN = [56.0262, 71.9008]

/** The 2 × 3 similarity transform taking the five points onto the template (Umeyama, as OpenCV's
 * getSimilarityTransformMatrix; points in float as OpenCV keeps them, sums in double) */
export function similarity(marks: Float32Array): number[] {
  const src = [0, 1, 2, 3, 4].map(k => [Math.fround(marks[4 + 2 * k]), Math.fround(marks[5 + 2 * k])])
  const sm = [Math.fround((src[0][0] + src[1][0] + src[2][0] + src[3][0] + src[4][0]) / 5), Math.fround((src[0][1] + src[1][1] + src[2][1] + src[3][1] + src[4][1]) / 5)]
  const sd = src.map(p => [Math.fround(p[0] - sm[0]), Math.fround(p[1] - sm[1])])
  const dd = TEMPLATE.map(p => [Math.fround(p[0] - TEMPLATE_MEAN[0]), Math.fround(p[1] - TEMPLATE_MEAN[1])])
  let a00 = 0, a01 = 0, a10 = 0, a11 = 0
  for (let i = 0; i < 5; i++) { a00 += dd[i][0] * sd[i][0]; a01 += dd[i][0] * sd[i][1]; a10 += dd[i][1] * sd[i][0]; a11 += dd[i][1] * sd[i][1] }
  a00 /= 5; a01 /= 5; a10 /= 5; a11 /= 5
  // SVD of the 2 × 2 A = U S Vt
  const { u, s, vt } = svd2(a00, a01, a10, a11)
  const d = [1, a00 * a11 - a01 * a10 < 0 ? -1 : 1]
  // R = U diag(d) Vt
  const R = [
    [u[0][0] * d[0] * vt[0][0] + u[0][1] * d[1] * vt[1][0], u[0][0] * d[0] * vt[0][1] + u[0][1] * d[1] * vt[1][1]],
    [u[1][0] * d[0] * vt[0][0] + u[1][1] * d[1] * vt[1][0], u[1][0] * d[0] * vt[0][1] + u[1][1] * d[1] * vt[1][1]],
  ]
  let v1 = 0, v2 = 0
  for (let i = 0; i < 5; i++) { v1 += sd[i][0] * sd[i][0]; v2 += sd[i][1] * sd[i][1] }
  v1 /= 5; v2 /= 5
  const scale = (1 / (v1 + v2)) * (s[0] * d[0] + s[1] * d[1])
  const tx = TEMPLATE_MEAN[0] - scale * (R[0][0] * sm[0] + R[0][1] * sm[1])
  const ty = TEMPLATE_MEAN[1] - scale * (R[1][0] * sm[0] + R[1][1] * sm[1])
  return [scale * R[0][0], scale * R[0][1], tx, scale * R[1][0], scale * R[1][1], ty]
}

/** SVD of a 2 × 2 matrix [[a, b], [c, d]]: U, the singular values (largest first), Vt */
function svd2(a: number, b: number, c: number, d: number) {
  const e = (a + d) / 2, f = (a - d) / 2, g = (c + b) / 2, h = (c - b) / 2
  const q = Math.hypot(e, h), r = Math.hypot(f, g)
  const s0 = q + r, s1 = q - r
  const a1 = Math.atan2(g, f), a2 = Math.atan2(h, e)
  const theta = (a2 - a1) / 2, phi = (a2 + a1) / 2
  // A = R(phi) diag(s0, s1) R(theta)
  const u = [[Math.cos(phi), -Math.sin(phi)], [Math.sin(phi), Math.cos(phi)]]
  const vt = [[Math.cos(theta), -Math.sin(theta)], [Math.sin(theta), Math.cos(theta)]]
  if (s1 < 0) {
    // keep both singular values positive: flip the second column of U
    return { u: [[u[0][0], -u[0][1]], [u[1][0], -u[1][1]]], s: [s0, -s1], vt }
  }
  return { u, s: [s0, s1], vt }
}

/** The 112 × 112 lined-up face (BGR), as cv2.warpAffine(INTER_LINEAR, border 0) makes it: source positions in
 * 1/32 pixel steps and 15-bit weights (OpenCV's fixed-point bilinear for 8-bit pictures) */
export function alignCrop(p: Pixels, marks: Float32Array): Uint8Array {
  const M = similarity(marks)
  // warpAffine samples src at inverse(M)·(x, y)
  const det = M[0] * M[4] - M[1] * M[3]
  const iM = [M[4] / det, -M[1] / det, (M[1] * M[5] - M[2] * M[4]) / det, -M[3] / det, M[0] / det, (M[2] * M[3] - M[0] * M[5]) / det]
  const S = 112, out = new Uint8Array(S * S * 3)
  const AB = 1024, BITS = 5, TAB = 32
  for (let y = 0; y < S; y++) {
    const X0 = Math.round((iM[1] * y + iM[2]) * AB), Y0 = Math.round((iM[4] * y + iM[5]) * AB)
    for (let x = 0; x < S; x++) {
      const adx = Math.round(iM[0] * x * AB), ady = Math.round(iM[3] * x * AB)
      const X = (X0 + adx + (1 << (10 - BITS - 1))) >> (10 - BITS), Y = (Y0 + ady + (1 << (10 - BITS - 1))) >> (10 - BITS)
      const sx = X >> BITS, sy = Y >> BITS, fx = (X & (TAB - 1)) / TAB, fy = (Y & (TAB - 1)) / TAB
      // 15-bit weights, rounded as OpenCV's table, the four summing to 32768
      const w = [Math.round((1 - fx) * (1 - fy) * 32768), Math.round(fx * (1 - fy) * 32768), Math.round((1 - fx) * fy * 32768), 0]
      w[3] = 32768 - w[0] - w[1] - w[2]
      for (let ch = 0; ch < 3; ch++) {
        const at = (xx: number, yy: number) => (xx >= 0 && yy >= 0 && xx < p.width && yy < p.height ? p.data[(yy * p.width + xx) * 3 + ch] : 0)
        const v = at(sx, sy) * w[0] + at(sx + 1, sy) * w[1] + at(sx, sy + 1) * w[2] + at(sx + 1, sy + 1) * w[3]
        out[(y * S + x) * 3 + ch] = Math.min(255, Math.max(0, (v + (1 << 14)) >> 15))
      }
    }
  }
  return out
}

/** SFace's input from the lined-up face: RGB, raw 0–255, 1 × 3 × 112 × 112 */
export function sfaceInput(aligned: Uint8Array): Tensor {
  const S = 112, data = new Float32Array(3 * S * S)
  for (let i = 0; i < S * S; i++) { data[i] = aligned[i * 3 + 2]; data[S * S + i] = aligned[i * 3 + 1]; data[2 * S * S + i] = aligned[i * 3] }
  return { data, dims: [1, 3, S, S] }
}

/** Who a face is: SFace's 128 numbers, unit length (faces.py FaceID.feature) */
export class FaceIdentity {
  constructor(private sface: Runner) {}

  async feature(p: Pixels, marks: Float32Array): Promise<Float32Array | null> {
    const out = await this.sface.run({ data: sfaceInput(alignCrop(p, marks)) })
    const v = Object.values(out)[0].data
    let n = 0
    for (let i = 0; i < v.length; i++) n += v[i] * v[i]
    n = Math.sqrt(n)
    return n > 0 ? Float32Array.from(v, x => x / n) : null
  }
}
