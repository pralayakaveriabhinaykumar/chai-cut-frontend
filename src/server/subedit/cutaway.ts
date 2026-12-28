// Copy of mobileR src/editor/subedit/cutaway.ts @ f258f53 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import { centred } from './frame'
import { section } from './plan'
import type { People } from './presence'
import { CUTAWAY_MS, type Cast, type CastSighting, type FBox, type ManualCutaway, type PlanSection, type SubEditOptions } from './types'

/**
 * Cutaways the person placed: at the moment they chose, the clip shows the face they tapped alone (a 9:16 crop, the
 * whole head in it, the face held in the middle) for SubEditOptions.cutawayMs, then goes back to the plan, the speaker
 * held in the middle again from the cut back (frame.ts centred). Every other frame stays as planned. A cutaway stays
 * inside its camera shot: it ends at the next camera cut if that comes first.
 *
 * The face is followed by place and size from the moment it was tapped, not by the reading's person numbers (at stage
 * events one face can have several, and one number can move to another face): a camera move is taken out first, a
 * face that was somebody else's a moment ago is never taken, and with two faces as near neither is.
 */

/** Smallest face followed (share of the picture's height) */
const MIN_H = 0.04
/** Lost for longer than this (REGAIN_SAME_ID_MS when the reading calls it the same person): not followed further */
const REGAIN_MS = 500, REGAIN_SAME_ID_MS = 1000
/** Same face from one reading to the next: centres this near (face widths; more for each second unseen), heights this alike */
const SAME_W = 0.45, SAME_H = 1.3
/** The head above the face box (face heights), kept in the crop */
const HAIR = 0.55
/** A piece of the plan left between a cutaway and a camera cut shorter than this would flash: the cutaway takes it */
const FLASH_MS = 500

type Sight = CastSighting

export function withManualCutaways(sections: PlanSection[], cast: Cast, people: People, opts: SubEditOptions, canvasAR: number): PlanSection[] {
  const taps = [...(opts.cutaways ?? [])].sort((a, b) => a.atMs - b.atMs)
  if (!taps.length || !cast.frames.length || !sections.length) return sections
  const sa = cast.width / Math.max(1, cast.height)
  const f = (ms: number) => Math.round((ms / 1000) * cast.fps)
  const len = Math.max(300, opts.cutawayMs ?? CUTAWAY_MS)
  const placed: Placed[] = []
  for (const tap of taps) {
    let i0 = cast.frames.findIndex((fr) => fr.t >= tap.atMs - 1)
    if (i0 < 0) continue
    const [a, b] = people.shots[people.shotOf[i0]]
    let i1 = i0
    while (i1 + 1 <= b && cast.frames[i1 + 1].t < tap.atMs + (tap.ms ?? len)) i1++
    // no flash of the plan before the camera cut, nor at its start
    if (b - i1 < f(FLASH_MS)) i1 = b
    if (i0 - a < f(FLASH_MS)) i0 = a
    // one at a time: one that would overlap the last is cut short to start after it
    const last = placed[placed.length - 1]
    if (last && i0 <= last.to) i0 = last.to + 1
    if (i1 - i0 + 1 < f(300)) continue
    const face = follow(cast, a, b, tap)
    if (!face) continue
    const track: (Sight | null)[] = []
    for (let i = i0; i <= i1; i++) track.push(face.get(i) ?? null)
    const faces = track.filter((s): s is Sight => !!s)
    // seen in the cutaway (it may look away for a moment: the crop holds)
    if (!faces.length) continue
    placed.push({ from: i0, to: i1, faces, track, who: personOf(face, i0, i1, people) ?? tap.p, auto: tap.auto })
  }
  if (!placed.length) return sections
  const out: PlanSection[] = []
  for (const s of sections) {
    let pos = s.from
    for (const c of placed) {
      if (c.to < s.from || c.from > s.to) continue
      if (c.from > pos) out.push(slice(s, pos, c.from - 1, cast, people))
      if (c.from >= s.from) out.push(cutawaySection(c, sections, s, cast, people, canvasAR, sa))
      pos = c.to + 1
    }
    if (pos <= s.to) out.push(slice(s, pos, s.to, cast, people))
  }
  // Back from a cutaway: the person in the middle again
  return out.map((s, k) => (k > 0 && out[k - 1].cutaway && !s.cutaway ? recentred(s, cast, people) : s))
}

interface Placed { from: number; to: number; faces: Sight[]; track: (Sight | null)[]; who: number; auto?: ManualCutaway['auto'] }

/** A single crop on someone, moved across to hold them in the middle (when their face is seen through most of it) */
function recentred(s: PlanSection, cast: Cast, people: People): PlanSection {
  const person = s.slots[0]?.person
  if (s.layout !== 'vertical' || s.slots.length !== 1 || person == null || s.whole) return s
  const faces: (FBox | null)[] = []
  for (let i = s.from; i <= s.to; i++) faces.push(people.kinds.get(person)?.[i] === 'f' ? people.boxes.get(person)?.[i] ?? null : null)
  if (faces.filter(Boolean).length < 0.5 * faces.length) return s
  return { ...s, slots: [{ ...s.slots[0], path: centred(s.slots[0].path, faces, cast.fps) }] }
}

/** The still crop on the tapped face: the whole head, and never a closer look than the single crops it is cut between */
function cutawaySection(c: Placed, sections: PlanSection[], host: PlanSection, cast: Cast, people: People, canvasAR: number, sa: number): PlanSection {
  const shot = people.shotOf[c.from]
  const near = cast.fps * 5
  const beside = sections.filter((s) => s.layout === 'vertical' && !s.cutaway && people.shotOf[s.from] === shot && s.slots[0]?.person != null && s.to >= c.from - near && s.from <= c.to + near)
  // As tall as the tallest of those (film style: the whole height, as film crops are); with none beside, as tall as
  // Sub-edit frames this person alone
  let tall = 1
  if (!host.film) {
    if (beside.length) tall = Math.max(...beside.flatMap((s) => s.slots[0].path.map((b) => b.h)))
    else if (people.boxes.has(c.who)) {
      const own = section({ from: c.from, to: c.to, people: [c.who], single: true }, cast, people, canvasAR, sa)
      tall = Math.max(...own.slots[0].path.map((b) => b.h))
    }
  }
  const base = section({ from: c.from, to: c.to, people: [], single: true, film: host.film }, cast, people, canvasAR, sa)
  const top = Math.min(...c.faces.map((s) => s.y - HAIR * s.h)), bottom = Math.max(...c.faces.map((s) => s.y + s.h))
  const left = Math.min(...c.faces.map((s) => s.x)), right = Math.max(...c.faces.map((s) => s.x + s.w))
  // big enough for the whole head and for every place the face goes in it (a still crop)
  let h = Math.min(1, Math.max(tall, (bottom - top) / 0.55, ((right - left) * 1.15 * sa) / canvasAR))
  let w = (h * canvasAR) / sa
  if (w > 1) { w = 1; h = Math.min(1, sa / canvasAR) }
  const y = Math.min(1 - h, Math.max(0, top - 0.06 * h))
  const x = Math.min(1 - w, Math.max(0, (left + right) / 2 - w / 2))
  const box: FBox = { x, y, w, h }
  return {
    ...base,
    layout: 'vertical',
    people: [c.who], around: host.around, talker: host.talker ?? null,
    slots: [{ ...base.slots[0], person: c.who, path: centred(base.slots[0].path.map(() => ({ ...box })), c.track, cast.fps) }],
    chosen: true,
    cutaway: c.auto ? { who: c.who, auto: c.auto } : { who: c.who },
  }
}

/** Frames [from, to] of a section, its paths cut to them (nothing else changes) */
function slice(s: PlanSection, from: number, to: number, cast: Cast, people: People): PlanSection {
  if (from === s.from && to === s.to) return s
  const cutAfter = to + 1 < cast.frames.length && people.shotOf[to + 1] !== people.shotOf[to]
  return {
    ...s, from, to,
    startMs: from === s.from ? s.startMs : cast.frames[from].t,
    endMs: to === s.to ? s.endMs : cutAfter ? people.shotStart[people.shotOf[to + 1]] : cast.frames[to + 1]?.t ?? s.endMs,
    atCut: from === s.from ? s.atCut : false,
    slots: s.slots.map((sl) => ({ ...sl, path: sl.path.slice(from - s.from, to - s.from + 1) })),
  }
}

/** The reading's person whose box is the followed face through most of [p, q] */
function personOf(face: Map<number, Sight>, p: number, q: number, people: People): number | null {
  const n = new Map<number, number>()
  for (let i = p; i <= q; i++) {
    const s = face.get(i)
    if (!s) continue
    for (const id of people.ids) { const b = people.boxes.get(id)![i]; if (b && Math.abs(b.x - s.x) < 1e-3 && Math.abs(b.y - s.y) < 1e-3) { n.set(id, (n.get(id) ?? 0) + 1); break } }
  }
  return [...n].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null
}

const cx = (s: Sight) => s.x + s.w / 2
const cy = (s: Sight) => s.y + s.h / 2
/** Two boxes on one face (the reading sometimes has both) */
const twice = (s: Sight, t: Sight) => Math.abs(cx(s) - cx(t)) < 0.4 * Math.max(s.w, t.w) && Math.abs(cy(s) - cy(t)) < 0.4 * Math.max(s.h, t.h)

/** The tapped face through frames [a, b] (its camera shot), from the tap both ways in time */
export function follow(cast: Cast, a: number, b: number, tap: ManualCutaway): Map<number, Sight> | null {
  const faces: Sight[][] = []
  for (let i = a; i <= b; i++) faces.push(cast.frames[i].s.filter((s) => s.k === 'f' && s.h >= MIN_H))
  const first = tapped(cast, faces, a, b, tap)
  if (!first) return null
  const out = new Map<number, Sight>([first])
  const gap = Math.round((REGAIN_MS / 1000) * cast.fps), longest = Math.round((REGAIN_SAME_ID_MS / 1000) * cast.fps)
  for (const dir of [1, -1]) {
    // places in stage coordinates: as if the camera had stood still since the tap
    let sx = 0, sy = 0
    let [at, last] = first, px = cx(last), py = cy(last)
    let others = faces[at - a].filter((s) => s !== last && !twice(s, last)).map((s) => ({ x: cx(s), y: cy(s), i: at }))
    for (let i = at + dir; i >= a && i <= b && Math.abs(i - at) <= longest; i += dir) {
      const here = faces[i - a]
      const [dx, dy] = moved(faces[i - dir - a], here)
      sx += dx; sy += dy
      const loose = SAME_W * (1 + (0.5 * (Math.abs(i - at) - 1)) / cast.fps / 2)
      const far = (s: Sight, x: number, y: number) => Math.hypot(cx(s) - sx - x, ((cy(s) - sy - y) * cast.height) / cast.width) / s.w
      const alike = (h: number, s: Sight) => Math.max(h / s.h, s.h / h) <= SAME_H
      const near = here.map((s) => ({ s, d: far(s, px, py) })).filter((c) => c.d <= loose && alike(last.h, c.s) && (Math.abs(i - at) <= gap || c.s.p === last.p)).sort((p, q) => p.d - q.d)
      const best = near[0], second = near.find((c) => best && c !== best && !twice(c.s, best.s))
      const theirs = best && others.some((o) => far(best.s, o.x, o.y) < best.d)
      const mine = best && !theirs && !(second && second.d < best.d * 1.5 + 0.1) ? best.s : null
      if (mine) { out.set(i, mine); at = i; last = mine; px = cx(mine) - sx; py = cy(mine) - sy }
      others = [
        ...here.filter((s) => s !== mine && !(mine && twice(s, mine)) && !(near.length > 0 && !mine && near.some((c) => c.s === s))).map((s) => ({ x: cx(s) - sx, y: cy(s) - sy, i })),
        ...others.filter((o) => Math.abs(i - o.i) <= cast.fps && !here.some((s) => s !== mine && far(s, o.x, o.y) < SAME_W)),
      ]
    }
  }
  return out
}

/** How far the whole picture moved from one reading to the next: the move that carries most faces onto a face (none: 0) */
function moved(from: Sight[], to: Sight[]): [number, number] {
  let best: [number, number] = [0, 0], most = -1
  const moves: [number, number][] = [[0, 0]]
  for (const s of from) for (const t of to) {
    const x = cx(t) - cx(s), y = cy(t) - cy(s)
    if (Math.abs(x) < 0.12 && Math.abs(y) < 0.12 && Math.max(s.h / t.h, t.h / s.h) < 1.15) moves.push([x, y])
  }
  for (const [x, y] of moves) {
    let n = 0
    for (const s of from) {
      let d = Infinity
      for (const t of to) if (Math.max(s.h / t.h, t.h / s.h) < 1.15) d = Math.min(d, Math.hypot(cx(s) + x - cx(t), cy(s) + y - cy(t)) / s.w)
      n += Math.max(0, 1 - d / 0.3)
    }
    n -= Math.hypot(x, y) // (the smaller move when two explain as much)
    if (n > most) { most = n; best = [x, y] }
  }
  return best
}

/** The reading of the tapped face: the one under the tap (the place decides), else the tapped person's nearest that moment */
function tapped(cast: Cast, faces: Sight[][], a: number, b: number, tap: ManualCutaway): [number, Sight] | null {
  const half = Math.round(cast.fps / 2)
  let at = a
  for (let i = a; i <= b; i++) if (Math.abs(cast.frames[i].t - tap.atMs) < Math.abs(cast.frames[at].t - tap.atMs)) at = i
  let best: [number, Sight] | null = null, least = 1
  for (let i = Math.max(a, at - half); i <= Math.min(b, at + half); i++) for (const s of faces[i - a]) {
    const d = Math.hypot((cx(s) - tap.x) / s.w, (cy(s) - tap.y) / s.h) + (0.5 * Math.abs(i - at)) / half
    if (d < least) { least = d; best = [i, s] }
  }
  if (best) return best
  let near = Infinity
  for (let i = a; i <= b; i++) for (const s of faces[i - a]) if (s.p === tap.p && Math.abs(i - at) < near) { near = Math.abs(i - at); best = [i, s] }
  return best
}
