/**
 * Sub-edit's reader on the device, stage 4: each face's points (backend subedit_reader/landmarks.py): how open the
 * mouth and an eye are, the smile, the mouth's width and the head's turn, from MediaPipe's Face Landmarker read on a
 * square close crop round the face. The crop and the maths are ported here; the landmarker itself is MediaPipe for
 * the web (the same model and version as the server's, 1.0.0), given through an injected interface.
 */
import { resize } from './resize'
import type { Face, Pixels } from './tracker'

/** MediaPipe's answer for one 256 × 256 RGB picture: its first face's points (0–1) and face pose, or null */
export interface Landmarker {
  detect(rgb: Uint8Array, side: number): { points: Array<[number, number, number]>; matrix: number[] | null } | null
}

const INNER_LIPS = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95]
const OUTER_LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146]
const LEFT_EYE = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]
const EYE_L = 33, EYE_R = 263
export const CROP = 256
const MARGIN = 1.8

const r2 = (v: number) => (v >= 0 ? Math.floor(v * 100 + 0.5) : -Math.floor(-v * 100 + 0.5)) / 100

/** An outline's height over its width, null when it has no width */
export function openness(pts: Array<[number, number]>): number | null {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
  const w = Math.max(...xs) - Math.min(...xs)
  if (w <= 0.001) return null
  return (Math.max(...ys) - Math.min(...ys)) / w
}

/** SceneReader.smile on the outer lips (pixels, y down): [corner lift in face heights × 100, mouth width / face width] */
export function smile(lips: Array<[number, number]>, tilt: number, bw: number, bh: number): [number, number] | null {
  if (lips.length <= 4 || bw <= 0 || bh <= 0) return null
  const c = Math.cos(-tilt), s = Math.sin(-tilt)
  const px: number[] = [], py: number[] = []
  for (const [lx, ly] of lips) { const x = lx / bh, y = -ly / bh; px.push(x * c - y * s); py.push(x * s + y * c) }
  let left = 0, right = 0
  for (let i = 1; i < px.length; i++) { if (px[i] < px[left]) left = i; if (px[i] > px[right]) right = i }
  const mid = py.reduce((a, b) => a + b, 0) / py.length
  return [((py[left] + py[right]) / 2 - mid) * 100, ((px[right] - px[left]) * bh) / bw]
}

/** The head's turn from MediaPipe's face pose (row-major 4 × 4), + towards the picture's right */
export function yawDegrees(m: number[]): number {
  return (Math.atan2(m[2], m[10]) * 180) / Math.PI
}

/** The crop MediaPipe is given for a face: square, mid grey past the picture's edge, scaled to 256 (RGB);
 * null when too small. Also where it sits: [x0, y0, side]. */
export function faceCrop(p: Pixels, face: Face): { rgb: Uint8Array; x0: number; y0: number; s: number } | null {
  const W = p.width, H = p.height
  const bx = face.box[0] * W, by = face.box[1] * H, bw = face.box[2] * W, bh = face.box[3] * H
  const [cbx, cby, cbw, cbh] = face.marks ? [face.marks[0], face.marks[1], face.marks[2], face.marks[3]] : [bx, by, bw, bh]
  const side = Math.max(cbw, cbh) * MARGIN
  if (side < 8) return null
  const cx = cbx + cbw / 2, cy = cby + cbh / 2
  const x0 = pyRound(cx - side / 2), y0 = pyRound(cy - side / 2), s = pyRound(side)
  const ax0 = Math.max(0, x0), ay0 = Math.max(0, y0), ax1 = Math.min(W, x0 + s), ay1 = Math.min(H, y0 + s)
  if (ax1 <= ax0 || ay1 <= ay0) return null
  const crop = new Uint8Array(s * s * 3).fill(110)
  for (let y = ay0; y < ay1; y++) crop.set(p.data.subarray((y * W + ax0) * 3, (y * W + ax1) * 3), ((y - y0) * s + (ax0 - x0)) * 3)
  const img = resize(crop, s, s, 3, CROP, CROP, s < CROP ? 'linear' : 'area')
  const rgb = new Uint8Array(CROP * CROP * 3)
  for (let i = 0; i < CROP * CROP; i++) { rgb[3 * i] = img[3 * i + 2]; rgb[3 * i + 1] = img[3 * i + 1]; rgb[3 * i + 2] = img[3 * i] }
  return { rgb, x0, y0, s }
}

/** Python's round(): halves to even */
function pyRound(x: number): number {
  const f = Math.floor(x), d = x - f
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1
}

/** Fills face.mouth, face.eye and face.react (yw, sm, mw) from MediaPipe's answer (landmarks.py FaceMarks.read) */
export function applyMarks(face: Face, p: Pixels, at: { x0: number; y0: number; s: number }, res: ReturnType<Landmarker['detect']>): void {
  if (!res || !res.points.length) return
  const W = p.width, H = p.height
  const bw = face.box[2] * W, bh = face.box[3] * H
  const k = at.s / CROP
  const pts: Array<[number, number]> = res.points.map(q => [q[0] * CROP * k + at.x0, q[1] * CROP * k + at.y0])
  face.mouth = openness(INNER_LIPS.map(i => pts[i]))
  face.eye = openness(LEFT_EYE.map(i => pts[i]))
  const a = pts[EYE_L], b = pts[EYE_R]
  const tilt = Math.atan2(-(b[1] - a[1]), b[0] - a[0])
  const react = face.react ?? { yw: null, sm: null, mw: null }
  const sml = smile(OUTER_LIPS.map(i => pts[i]), tilt, bw, bh)
  if (sml) { react.sm = r2(sml[0]); react.mw = r2(sml[1]) }
  if (res.matrix) react.yw = r2(yawDegrees(res.matrix))
  face.react = react
}

export async function readMarks(lm: Landmarker, p: Pixels, face: Face): Promise<void> {
  const c = faceCrop(p, face)
  if (!c) return
  applyMarks(face, p, c, lm.detect(c.rgb, CROP))
}
