/**
 * Sub-edit's reader on the device, stage 3: the tracker and the grouping of its pieces into people, ported rule
 * for rule from the server reader (backend src/python/subedit_reader/tracker.py, itself SceneReader.swift's
 * Piece, Tracker and Grouped). Boxes are [x, y, w, h], fractions of the picture from the top-left.
 *
 * The one change: who a face is (SFace) runs on onnxruntime-web, which answers asynchronously, so step() and
 * update() are async. Everything else, order included, is the Python's; the lab replays the server's own tracker
 * calls into this and compares the people and frames (stage 3 parity).
 */

export type Box = [number, number, number, number]

export interface React { yw: number | null; sm: number | null; mw: number | null }

/** One face in a frame (faces.py Face) */
export interface Face {
  box: Box
  conf: number
  mouth: number | null
  eye: number | null
  sharp: number | null
  attention: number | null
  /** YuNet's row in pixels: box, five points, score (SFace lines the face up on it) */
  marks: Float32Array | null
  react: React | null
  bright: boolean
  frameLuma: number
  faceLuma: number
}

/** A frame as the tracker sees it: BGR bytes and its size */
export interface Pixels { data: Uint8Array; width: number; height: number }

/** Who a face is (faces.py FaceID): SFace's 128 numbers, unit length; null when it can't be read */
export interface FaceIdentity {
  feature(pixels: Pixels, marks: Float32Array): Promise<Float32Array | null>
}

export const SAME_PERSON_BY_FACE = 0.5      // FaceID.same_person

export function alike(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

export const midX = (b: Box) => b[0] + b[2] / 2
export const midY = (b: Box) => b[1] + b[3] / 2
const offset = (b: Box, dx: number, dy: number): Box => [b[0] + dx, b[1] + dy, b[2], b[3]]

/** Swift's (v·10^k).rounded() / 10^k: halves away from zero */
export function rnd(v: number, k: number): number {
  const s = 10 ** k
  return (v >= 0 ? Math.floor(v * s + 0.5) : -Math.floor(-v * s + 0.5)) / s
}

export function iou(a: Box, b: Box): number {
  const iw = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])
  const ih = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1])
  if (iw <= 0 || ih <= 0) return 0
  const inter = iw * ih
  return inter / Math.max(1e-9, a[2] * a[3] + b[2] * b[3] - inter)
}

export type Kind = 'f' | 'b' | 'g'

export interface Sample {
  t: number
  box: Box
  kind: Kind
  mouth: number | null
  sharp: number | null
  attention: number | null
  react: React | null
}

const sample = (t: number, box: Box, kind: Kind, mouth: number | null = null, sharp: number | null = null, attention: number | null = null, react: React | null = null): Sample =>
  ({ t, box, kind, mouth, sharp, attention, react })

/** The thumbnail kept for a piece: a BGR crop and its size */
export interface Thumb { data: Uint8Array; width: number; height: number }

export class Piece {
  vx = 0
  vy = 0
  lastSeen: number
  start: number
  hits = 0
  open = true
  samples: Sample[] = []
  eyes: number[] = []
  eyeTimes: number[] = []
  idTimes: number[] = []
  ids: Float32Array[] = []
  lastPrint = -10_000
  thumb: Thumb | null = null
  thumbArea = 0
  thumbAt: [number, Box] = [0, [0, 0, 0, 0]]
  /** Talking at each 40 ms from the clip's start (talk.ts) */
  talk = new Map<number, number>()
  sharp: number | null = null
  body: Box | null = null
  faceInBody: [number, number] = [0.5, 0.18]
  identity: Float32Array | null = null

  constructor(public id: number, public shot: number, public box: Box, t: number) {
    this.lastSeen = t
    this.start = t
  }

  /** Their talking score around a moment (±80 ms), null when unread */
  talking(t: number, startMs: number): number | null {
    const i = Math.floor((t - startMs) / 40 + 0.5)
    const v: number[] = []
    for (let k = -2; k <= 2; k++) if (this.talk.has(i + k)) v.push(this.talk.get(i + k)!)
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
  }

  /** Their typical face: the average of the readings that agree (an odd one is left out) */
  settleIdentity(): void {
    if (!this.ids.length) { this.identity = null; return }
    const average = (v: Float32Array[]) => {
      const m = new Float64Array(v[0].length)
      for (const x of v) for (let i = 0; i < m.length; i++) m[i] += x[i]
      let n = 0
      for (let i = 0; i < m.length; i++) n += m[i] * m[i]
      const d = Math.max(1e-6, Math.sqrt(n))
      return Float32Array.from(m, x => x / d)
    }
    const sums = this.ids.map(a => this.ids.reduce((s, b) => s + alike(a, b), 0))
    let best = 0
    for (let k = 1; k < sums.length; k++) if (sums[k] > sums[best]) best = k
    let m = this.ids[best]
    for (let r = 0; r < 2; r++) {
      const near = this.ids.filter(x => alike(x, m) > 0.5)
      if (near.length) m = average(near)
    }
    this.identity = m
  }

  predicted(t: number): Box {
    const dt = (t - this.lastSeen) / 1000
    return offset(this.box, this.vx * dt, this.vy * dt)
  }
}

/** Tracker.assign: the best pairing of followed faces with detections (pairs first, then low cost) */
export function assign(tracks: Box[], dets: Box[], gate = 1.2, sharpness: [Array<number | null>, Array<number | null>] | null = null): Array<[number, number]> {
  if (!tracks.length || !dets.length) return []
  const cost = (a: Box, b: Box) => {
    const size = Math.max(a[2], 0.01)
    const d = Math.hypot(midX(a) - midX(b), midY(a) - midY(b)) / size
    const ratio = Math.max(a[2], b[2]) / Math.max(0.001, Math.min(a[2], b[2]))
    if (d > gate * 1.6 || ratio > 1.5) return Infinity
    return d + (ratio - 1) * 0.8
  }
  const c = tracks.map(t => dets.map(d => cost(t, d)))
  if (sharpness) {
    const [ts, ds] = sharpness
    for (let i = 0; i < c.length; i++) for (let j = 0; j < c[i].length; j++) {
      const a = ts[i], b = ds[j]
      if (a != null && b != null && a > 0 && b > 0 && Math.max(a, b) / Math.min(a, b) > 4) c[i][j] = Infinity
    }
  }
  const n = tracks.length, m = dets.length
  if (n <= 7 && m <= 7) {
    let best: Array<[number, number]> = []
    let bestScore = -Infinity
    const cur: Array<[number, number]> = []
    const go = (i: number, used: number, total: number) => {
      if (i === n) {
        const score = cur.length * 100 - total
        if (score > bestScore) { bestScore = score; best = cur.map(p => [p[0], p[1]]) }
        return
      }
      go(i + 1, used, total)
      for (let j = 0; j < m; j++) {
        if (!((used >> j) & 1) && Number.isFinite(c[i][j])) {
          cur.push([i, j])
          go(i + 1, used | (1 << j), total + c[i][j])
          cur.pop()
        }
      }
    }
    go(0, 0, 0)
    return best
  }
  const pairs: Array<[number, number, number]> = []
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) if (Number.isFinite(c[i][j])) pairs.push([i, j, c[i][j]])
  pairs.sort((a, b) => a[2] - b[2])
  const ti = new Set<number>(), dj = new Set<number>()
  const out: Array<[number, number]> = []
  for (const [i, j] of pairs) if (!ti.has(i) && !dj.has(j)) { ti.add(i); dj.add(j); out.push([i, j]) }
  return out
}

export interface Person { id: number; thumb: string | null; seenMs: number; alive: boolean; bestMs: number; bestBox: Box }

export class Tracker {
  static keepMs = 4000
  static sure = 0.6
  static samePerson = 0.62
  static samePersonAlone = 0.5
  static stillMoves = 0.0025
  static stillChanges = 0.06

  shot = 0
  next = 0
  pieces: Piece[] = []
  retroShots = 0

  constructor(public fps: number, public faceId: FaceIdentity | null) {}

  /** Everyone seen a moment ago is gone and only different faces are there: the camera cut */
  allJumped(t: number, since: number, faces: Face[]): boolean {
    const recent = this.pieces.filter(p => p.open && p.lastSeen >= since - 1 && p.hits >= Math.trunc(this.fps / 2))
    const sureFaces = faces.filter(f => f.conf >= Tracker.sure)
    if (!recent.length || !sureFaces.length) return false
    return assign(recent.map(p => p.predicted(t)), faces.map(f => f.box)).length === 0
  }

  movingFast(t: number): boolean {
    return this.pieces.some(p => p.open && t - p.lastSeen < 500 && Math.hypot(p.vx, p.vy) > 0.5)
  }

  cut(_t: number): void {
    for (const p of this.pieces) if (p.open) p.open = false
    this.shot += 1
  }

  /** A cut CutFinder3 added ~1.9 s late: what was followed from tc up to tu belongs to a new shot */
  cutBack(tc: number, tu: number | null): void {
    const end = tu != null ? tu : Infinity
    let newShot: number
    if (tu == null) { this.shot += 1; newShot = this.shot } else { this.retroShots += 1; newShot = 1_000_000 + this.retroShots }
    const made: Piece[] = []
    for (const p of this.pieces) {
      if (!p.samples.length) continue
      const first = p.samples[0], last = p.samples[p.samples.length - 1]
      if (!(last.t >= tc && first.t < end)) continue
      if (first.t >= tc) { p.shot = newShot; continue }
      const after = p.samples.filter(s => s.t >= tc)
      const before = p.samples.filter(s => s.t < tc)
      p.samples = before
      const wasOpen = p.open
      p.open = false
      if (before.length) { p.lastSeen = before[before.length - 1].t; p.box = before[before.length - 1].box }
      p.hits = Math.max(0, p.hits - after.length)
      let q: Piece | null = null
      const fi = after.findIndex(s => s.kind !== 'g')
      if (fi >= 0) {
        const moved = after.slice(fi)
        q = new Piece(this.next, newShot, moved[moved.length - 1].box, moved[0].t)
        this.next += 1
        q.samples = moved; q.lastSeen = moved[moved.length - 1].t; q.hits = moved.length; q.open = wasOpen
        if (wasOpen) { q.vx = p.vx; q.vy = p.vy; q.sharp = p.sharp; q.body = p.body; q.faceInBody = p.faceInBody }
      }
      const split = <T>(v: T[], times: number[]): [T[], number[], T[], number[]] => {
        if (v.length !== times.length) return [v, times, [], []]
        let k = times.findIndex(x => x >= tc)
        if (k < 0) k = v.length
        return [v.slice(0, k), times.slice(0, k), v.slice(k), times.slice(k)]
      }
      const [ids1, idt1, ids2, idt2] = split(p.ids, p.idTimes)
      p.ids = ids1; p.idTimes = idt1
      const [eyes1, eyt1, eyes2, eyt2] = split(p.eyes, p.eyeTimes)
      p.eyes = eyes1; p.eyeTimes = eyt1
      if (q) {
        q.ids = ids2; q.idTimes = idt2; q.eyes = eyes2; q.eyeTimes = eyt2
        q.lastPrint = q.idTimes.length ? q.idTimes[q.idTimes.length - 1] : -10_000
        if (p.thumbAt[0] >= tc) { q.thumb = p.thumb; q.thumbAt = p.thumbAt; q.thumbArea = p.thumbArea }
        if (q.ids.length) q.settleIdentity()
        made.push(q)
      }
      if (p.thumbAt[0] >= tc) { p.thumb = null; p.thumbArea = 0 }
      p.lastPrint = p.idTimes.length ? p.idTimes[p.idTimes.length - 1] : -10_000
      if (p.identity != null || p.ids.length) p.settleIdentity()
    }
    this.pieces.push(...made)
  }

  async step(t: number, faces: Face[], bodies: Box[], pixels: Pixels): Promise<void> {
    for (const p of this.pieces) if (p.open && t - p.lastSeen > Tracker.keepMs) p.open = false
    let active = this.pieces.filter(p => p.open)
    const unused = faces.map((_, i) => i)

    // 1. Sure faces, then 2. unsure ones, each paired with the followed faces the best way overall
    for (let pass = 0; pass < 2; pass++) {
      const cands = unused.filter(i => (faces[i].conf >= Tracker.sure) === (pass === 0))
      const pairs = assign(active.map(p => p.predicted(t)), cands.map(i => faces[i].box), 1.2,
        [active.map(p => p.sharp), cands.map(i => faces[i].sharp)])
      for (const [ti, ci] of pairs) {
        const f = faces[cands[ci]]
        await this.update(active[ti], t, f.box, 'f', f.mouth, f.eye, pixels, f.conf, f.sharp, f.attention, f.marks, f.react)
        unused.splice(unused.indexOf(cands[ci]), 1)
      }
      active = active.filter(p => p.lastSeen !== t)
    }

    // Each face seen now: the body it belongs to, remembered with where the face sits in it
    const bodyOf = (face: Box): number | null => {
      let best: number | null = null
      for (let j = 0; j < bodies.length; j++) {
        const b = bodies[j]
        if (b[0] <= midX(face) && midX(face) <= b[0] + b[2] && b[1] <= midY(face) && midY(face) <= b[1] + b[3] * 0.5) {
          if (best == null || b[2] * b[3] < bodies[best][2] * bodies[best][3]) best = j
        }
      }
      return best
    }
    const taken = new Set<number>()
    for (const f of faces) { const j = bodyOf(f.box); if (j != null) taken.add(j) }
    for (const p of this.pieces) {
      if (p.open && p.lastSeen === t) {
        const j = bodyOf(p.box)
        if (j != null) {
          const b = bodies[j]
          p.body = b
          p.faceInBody = [(midX(p.box) - b[0]) / Math.max(0.001, b[2]), (midY(p.box) - b[1]) / Math.max(0.001, b[3])]
        }
      }
    }

    // 3. Still unseen: followed by their body; the head goes where their face sat in it
    const free = bodies.map((_, j) => j).filter(j => !taken.has(j))
    if (active.length && free.length) {
      const used = new Set<number>()
      const order = [...active].sort((a, b) => b.lastSeen - a.lastSeen)
      for (const p of order) {
        const last = p.body
        if (!last) continue
        let bestJ = -1, bestV = -Infinity
        for (const j of free) {
          if (used.has(j)) continue
          const b = bodies[j]
          const near = Math.hypot(midX(b) - midX(last), midY(b) - midY(last)) / Math.max(0.01, last[2])
          const v = iou(b, last) - near * 0.2
          if (v > bestV) { bestV = v; bestJ = j }
        }
        if (bestJ < 0) continue
        const b = bodies[bestJ]
        const near = Math.hypot(midX(b) - midX(last), midY(b) - midY(last)) / Math.max(0.01, last[2])
        const sizeOk = b[2] / last[2] < 1.6 && last[2] / b[2] < 1.6
        if (!(sizeOk && (iou(b, last) > 0.25 || near < 0.6))) continue
        used.add(bestJ)
        const w = p.box[2], h = p.box[3]
        const cx = b[0] + p.faceInBody[0] * b[2], cy = b[1] + p.faceInBody[1] * b[3]
        await this.update(p, t, [cx - w / 2, cy - h / 2, w, h], 'b', null, null, null, 0)
        p.body = b
      }
      active = active.filter(p => p.lastSeen !== t)
      // Never seen with a body yet: an upper body where they were headed (the head is its top)
      const rest = free.filter(j => !used.has(j))
      if (active.length && rest.length) {
        const heads: Box[] = rest.map(j => {
          const b = bodies[j]
          const w = b[2] * 0.42, h = w * 1.25
          return [midX(b) - w / 2, b[1] + b[3] * 0.02, w, h]
        })
        for (const [ti, hi] of assign(active.map(p => p.predicted(t)), heads, 0.9)) {
          const p = active[ti]
          const pred = p.predicted(t)
          await this.update(p, t, [midX(heads[hi]) - pred[2] / 2, midY(heads[hi]) - pred[3] / 2, pred[2], pred[3]], 'b', null, null, null, 0)
          p.body = bodies[rest[hi]]
        }
        active = active.filter(p => p.lastSeen !== t)
      }
    }

    // 4. Not seen at all: where they're headed (slowing down), for up to a second in the record
    for (const p of active) {
      if (t - p.lastSeen <= 1000) p.samples.push(sample(t, p.predicted(t), 'g'))
      p.vx *= 0.8
      p.vy *= 0.8
    }

    // 5. Sure faces nobody claimed: someone new
    for (const i of unused) {
      const f = faces[i]
      if (f.conf >= Tracker.sure) {
        const p = new Piece(this.next, this.shot, f.box, t)
        this.next += 1
        this.pieces.push(p)
        await this.update(p, t, f.box, 'f', f.mouth, f.eye, pixels, f.conf, f.sharp, f.attention, f.marks, f.react)
      }
    }
  }

  async update(p: Piece, t: number, box: Box, kind: Kind, mouth: number | null, eye: number | null, pixels: Pixels | null,
    conf: number, sharp: number | null = null, attention: number | null = null, marks: Float32Array | null = null, react: React | null = null): Promise<void> {
    const dt = Math.max(1, t - p.lastSeen) / 1000
    if (p.hits > 0 && dt < 1.5) {
      const nvx = (midX(box) - midX(p.box)) / dt
      const nvy = (midY(box) - midY(p.box)) / dt
      p.vx = p.vx * 0.5 + nvx * 0.5
      p.vy = p.vy * 0.5 + nvy * 0.5
    }
    // A face's size changes slowly; its position follows the detection
    const w = p.hits > 0 ? p.box[2] * 0.7 + box[2] * 0.3 : box[2]
    const h = p.hits > 0 ? p.box[3] * 0.7 + box[3] * 0.3 : box[3]
    p.box = [midX(box) - w / 2, midY(box) - h / 2, w, h]
    p.lastSeen = t
    p.hits += 1
    p.samples.push(sample(t, p.box, kind, mouth, sharp, attention, react))
    if (eye != null) { p.eyes.push(eye); p.eyeTimes.push(t) }
    if (sharp != null) p.sharp = p.sharp != null ? p.sharp * 0.7 + sharp * 0.3 : sharp
    if (kind !== 'f' || !pixels) return
    const H = pixels.height, W = pixels.width
    const facePx = box[3] * H
    // Who they are: SFace every half second, on faces at least 40 px tall
    if (this.faceId && marks && facePx >= 40 && t - p.lastPrint >= 500 && p.ids.length < 16) {
      const v = await this.faceId.feature(pixels, marks)
      if (v) { p.ids.push(v); p.idTimes.push(t); p.lastPrint = t }
    }
    // Their clearest face, for the people list
    const area = box[2] * box[3] * conf
    if (area > p.thumbArea) {
      p.thumbArea = area
      p.thumbAt = [t, box]
      const x0 = Math.max(0, box[0] - box[2] * 0.35), y0 = Math.max(0, box[1] - box[3] * 0.35)
      const x1 = Math.min(1, box[0] + box[2] * 1.35), y1 = Math.min(1, box[1] + box[3] * 1.35)
      p.thumb = crop(pixels, Math.trunc(x0 * W), Math.trunc(y0 * H), Math.trunc(x1 * W), Math.trunc(y1 * H))
    }
  }

  // ── Pieces → people ──────────────────────────────────────────────────────────

  people(): Grouped {
    const debug: string[] = []
    const minFace = Math.max(3, Math.trunc(this.fps * 0.5))
    const enough = this.pieces.filter(p => p.samples.filter(s => s.kind === 'f').length >= minFace)
    for (const p of enough) p.settleIdentity()
    // Still pictures aren't joined to a real person, unless known by face identity
    const kept = enough.filter(p => this.alive([p]) || p.identity != null).sort((a, b) => b.hits - a.hits)
    const stills = enough.filter(p => !this.alive([p]) && p.identity == null)
    for (const p of this.pieces) {
      const [faces, moves, changes] = this.liveness([p])
      debug.push(`piece ${p.id} shot ${p.shot}: ${faces} faces, moves ${moves.toFixed(4)}, changes ${changes.toFixed(4)}` + (this.alive([p]) ? '' : ' — a still picture (left out)'))
    }
    const apart: number[] = []
    for (let i = 0; i < kept.length; i++) for (let k = i + 1; k < kept.length; k++) {
      const a = kept[i], b = kept[k]
      if (this.overlaps(a, b) && !this.sameSpot(a, b)) {
        const d = this.likeness(a, b)[0]
        if (Number.isFinite(d)) apart.push(d)
      }
    }
    apart.sort((a, b) => a - b)
    const typical = apart.length ? apart[Math.min(apart.length - 1, Math.trunc(apart.length / 5))] : null
    const same = typical != null ? Math.max(Tracker.samePersonAlone * 0.5, Math.min(Tracker.samePerson, typical * 0.5)) : Tracker.samePersonAlone
    const sameById = 1 - SAME_PERSON_BY_FACE
    debug.push('different people read ' + apart.slice(0, 8).map(d => d.toFixed(3)).join(' ') + ` → same person under ${same.toFixed(3)}`)
    const members: Piece[][] = kept.map(p => [p])
    const nk = kept.length
    const apartOk = kept.map((_, i) => kept.map((__, j) => i !== j && !this.overlaps(kept[i], kept[j])))
    const like: Array<Array<[number, boolean]>> = kept.map((_, i) => kept.map((__, j) => (i < j ? this.likeness(kept[i], kept[j]) : [Infinity, false])))
    const here = kept.map((_, i) => i)
    while (here.length > 1) {
      let best: [number, number, number] | null = null
      for (let x = 0; x < here.length; x++) {
        const i = here[x]
        for (const j of here.slice(x + 1)) {
          if (!apartOk[i][j]) continue
          const [d, byId] = like[i][j]
          const margin = (byId ? sameById : same) - d
          if (margin > 0 && margin > (best ? best[2] : 0)) best = [i, j, margin]
        }
      }
      if (!best) break
      const [i, j, mg] = best
      debug.push(`joined ${members[i].map(p => p.id).join(',')} + ${members[j].map(p => p.id).join(',')} (${mg.toFixed(3)} to spare)`)
      const wi = this.weight(members[i]), wj = this.weight(members[j])
      members[i] = members[i].concat(members[j])
      members[j] = []
      here.splice(here.indexOf(j), 1)
      for (const k of here) {
        if (k === i) continue
        const a = like[Math.min(i, k)][Math.max(i, k)], b = like[Math.min(j, k)][Math.max(j, k)]
        let c: [number, boolean]
        if (a[1] !== b[1]) c = a[1] ? a : b
        else if (!Number.isFinite(a[0]) || !Number.isFinite(b[0])) c = Number.isFinite(a[0]) ? a : b
        else c = [(a[0] * wi + b[0] * wj) / (wi + wj), a[1]]
        like[Math.min(i, k)][Math.max(i, k)] = c
        const ok = apartOk[i][k] && apartOk[j][k]
        apartOk[i][k] = ok
        apartOk[k][i] = ok
      }
    }
    let groups = members.filter(g => g.length)
    groups.sort((a, b) => b.reduce((s, p) => s + p.hits, 0) - a.reduce((s, p) => s + p.hits, 0))
    groups = groups.concat(stills.map(p => [p]))
    const people: Person[] = []
    const thumbs = new Map<number, Thumb>()
    const personOf = new Map<number, number>()
    groups.forEach((group, i) => {
      for (const p of group) personOf.set(p.id, i)
      let bestP = group[0]
      for (const p of group) if (p.thumbArea > bestP.thumbArea) bestP = p
      if (bestP.thumb) thumbs.set(i, bestP.thumb)
      let seen = 0
      for (const p of group) {
        const ts = p.samples.filter(s => s.kind !== 'g').map(s => s.t)
        // (summed in Python's order: the gaps first, then the frame's own length, then onto the total)
        let gaps = 0
        for (let k = 1; k < ts.length; k++) gaps += Math.min(ts[k] - ts[k - 1], 1000 / this.fps)
        seen += 1000 / this.fps + gaps
      }
      const [bt, bb] = bestP.thumbAt
      people.push({ id: i, thumb: null, seenMs: seen, alive: group.some(p => this.alive([p])), bestMs: bt, bestBox: [bb[0], bb[1], bb[2], bb[3]] })
    })
    return new Grouped(people, thumbs, debug, personOf, this.pieces, this.fps)
  }

  sameSpot(a: Piece, b: Piece): boolean {
    const at = new Map<number, Box>()
    for (const s of a.samples) if (s.kind === 'f' && !at.has(Math.trunc(s.t))) at.set(Math.trunc(s.t), s.box)
    const shared = b.samples.filter(s => s.kind === 'f' && at.has(Math.trunc(s.t))).map(s => iou(at.get(Math.trunc(s.t))!, s.box))
    return shared.length > 0 && shared.reduce((x, y) => x + y, 0) / shared.length > 0.3
  }

  overlaps(a: Piece, b: Piece): boolean {
    const at = new Set(a.samples.filter(s => s.kind !== 'g').map(s => Math.trunc(s.t)))
    return b.samples.some(s => s.kind !== 'g' && at.has(Math.trunc(s.t)))
  }

  weight(g: Piece[]): number {
    return g.reduce((s, p) => s + Math.min(p.hits, this.fps * 4), 0)
  }

  /** 0 = surely the same, higher = less alike; SFace when both have it */
  likeness(a: Piece, b: Piece): [number, boolean] {
    if (a.identity && b.identity) return [1 - alike(a.identity, b.identity), true]
    return [Infinity, false]
  }

  liveness(group: Piece[]): [number, number, number] {
    const faces = group.flatMap(p => p.samples.filter(s => s.kind === 'f'))
    if (faces.length <= 5) return [faces.length, 1, 1]
    const std = (v: number[]) => {
      const m = v.reduce((a, b) => a + b, 0) / v.length
      return Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / v.length)
    }
    const moves = std(faces.map(s => midX(s.box))) + std(faces.map(s => midY(s.box)))
    const mouths = faces.filter(s => s.mouth != null).map(s => s.mouth!)
    const eyes = group.flatMap(p => p.eyes)
    const changes = (mouths.length > 5 ? std(mouths) : 0) + (eyes.length > 5 ? std(eyes) : 0)
    return [faces.length, moves, changes]
  }

  alive(group: Piece[]): boolean {
    const [faces, moves, changes] = this.liveness(group)
    if (faces < Math.trunc(this.fps * 3)) return true
    if (moves < Tracker.stillMoves * 0.8) return false
    return moves > Tracker.stillMoves || changes > Tracker.stillChanges
  }
}

/** A BGR crop [x0, x1) × [y0, y1) of a frame (numpy slicing: empty when it has no size) */
function crop(p: Pixels, x0: number, y0: number, x1: number, y1: number): Thumb | null {
  x1 = Math.min(x1, p.width); y1 = Math.min(y1, p.height)
  const w = x1 - x0, h = y1 - y0
  if (w <= 0 || h <= 0) return null
  const out = new Uint8Array(w * h * 3)
  for (let r = 0; r < h; r++) out.set(p.data.subarray(((y0 + r) * p.width + x0) * 3, ((y0 + r) * p.width + x1) * 3), r * w * 3)
  return { data: out, width: w, height: h }
}

/** A cast frame's sighting (Cast.frames[].s[]) */
export interface Sighting {
  p: number; x: number; y: number; w: number; h: number
  m: number | null; k: Kind; q: number | null; a: number | null; v: number | null; s: number | null
  yw: number | null; sm: number | null; mw: number | null
}

export class Grouped {
  constructor(public people: Person[], public thumbs: Map<number, Thumb>, public debug: string[], public personOf: Map<number, number>,
    public pieces: Piece[], public fps: number) {}

  frames(times: number[], startMs: number): Array<{ t: number; s: Sighting[] }> {
    const byTime = new Map<number, Sighting[]>()
    const grid = new Set(times.map(t => Math.floor(t + 0.5)))
    for (const p of this.pieces) {
      const who = this.personOf.get(p.id)
      if (who === undefined) continue
      const mouths: Array<[number, number]> = p.samples.filter(s => s.kind === 'f' && s.mouth != null).map(s => [s.t, s.mouth!])
      for (const s of p.samples) {
        if (!grid.has(Math.floor(s.t + 0.5))) continue
        const talk = p.talking(s.t, startMs)
        const mv = s.kind === 'f' ? movement(mouths, s.t) : null
        const r = s.react ?? { yw: null, sm: null, mw: null }
        if (!byTime.has(s.t)) byTime.set(s.t, [])
        byTime.get(s.t)!.push({
          p: who, x: rnd(s.box[0], 4), y: rnd(s.box[1], 4), w: rnd(s.box[2], 4), h: rnd(s.box[3], 4),
          m: s.mouth == null ? null : rnd(s.mouth, 4), k: s.kind,
          q: s.sharp == null ? null : rnd(s.sharp, 1), a: s.attention == null ? null : rnd(s.attention, 4),
          v: mv == null ? null : rnd(mv, 4), s: talk == null ? null : rnd(talk, 2),
          yw: r.yw, sm: r.sm, mw: r.mw,
        })
      }
    }
    const rank: Record<Kind, number> = { f: 0, b: 1, g: 2 }
    return times.map(t => {
      const seen = new Set<number>()
      const s: Sighting[] = []
      for (const x of [...(byTime.get(t) ?? [])].sort((a, b) => rank[a.k] - rank[b.k])) {
        if (!seen.has(x.p)) { seen.add(x.p); s.push(x) }
      }
      return { t: rnd(t, 4), s }
    })
  }
}

/** Mouth movement around t (±150 ms): the change of openness per second over consecutive readings */
export function movement(mouths: Array<[number, number]>, t: number): number | null {
  const near = mouths.filter(m => Math.abs(m[0] - t) <= 150)
  if (near.length < 2) return null
  let change = 0
  for (let i = 1; i < near.length; i++) change += Math.abs(near[i][1] - near[i - 1][1])
  return change / Math.max(0.05, (near[near.length - 1][0] - near[0][0]) / 1000)
}
