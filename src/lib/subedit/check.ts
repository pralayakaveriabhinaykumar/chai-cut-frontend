// Copy of mobileR src/editor/subedit/check.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import { inside } from './frame'
import { mainSlot, MIN_SECTION_MS, section, turnsOf, type Run } from './plan'
import type { People } from './presence'
import type { Cast, CheckReport, FBox, PlanSection, SubEditOptions } from './types'

/**
 * The checker: every frame of every box of the plan, before anyone sees it. A problem is repaired
 * (a looser crop, then a wide view that shows everyone, which is never wrong) and the plan checked
 * again; what's left is reported, and should always be nothing.
 *
 *   cutoff     a box's person isn't wholly inside its crop (only their face's part inside the picture counts)
 *   outside    a crop reaches past the picture (black bars)
 *   duplicate  one person in two boxes
 *   missing    a box's person isn't in the shot for much of its section
 *   count      a box for everyone in the shot is missing: two shown as one, three as two (unless one talks on and on)
 *   talker     whoever really has the floor isn't in the main box (top of a split, middle of a trio), or isn't shown
 *   short      a section too short to read, not at a camera cut
 *   shaky      the crop jerks (a sudden change of speed)
 *   lost       someone in the shot left out of the wide view
 */
type Kind = 'cutoff' | 'outside' | 'duplicate' | 'missing' | 'count' | 'short' | 'shaky' | 'lost' | 'talker'

/** Max change of the crop's speed: share of the picture per second, per second (0.02 a frame at 12 fps) */
const JERK_PER_S2 = 2.88

export function check(sections: PlanSection[], people: People, cast: Cast, opts: SubEditOptions): { problems: Map<number, Set<Kind>>; counts: Record<string, number>; checked: number } {
  const problems = new Map<number, Set<Kind>>()
  const counts: Record<string, number> = {}
  let checked = 0
  const add = (i: number, k: Kind) => { if (!problems.has(i)) problems.set(i, new Set()); problems.get(i)!.add(k); counts[k] = (counts[k] ?? 0) + 1 }
  const minFrames = Math.round((MIN_SECTION_MS / 1000) * cast.fps)

  sections.forEach((s, si) => {
    const len = s.to - s.from + 1
    const persons = s.slots.map((x) => x.person).filter((p): p is number => p != null)
    if (new Set(persons).size !== persons.length) add(si, 'duplicate')
    const jerk = JERK_PER_S2 / (cast.fps * cast.fps)
    if (len < minFrames && !s.atCut && si > 0 && si < sections.length - 1) add(si, 'short')
    if (opts.only == null && !s.single && !s.solo && persons.length < Math.min(3, s.around.length) && s.layout !== 'wide' && persons.length > 0) add(si, 'count')
    // (read again from who talks, not from what the planner noted)
    if (opts.only == null && !s.single && persons.length > 0) {
      for (const t of turnsOf(s.from, s.to, people, minFrames)) {
        if (t.who == null || t.to - t.from + 1 < minFrames) continue
        const here = people.present.get(t.who)
        let there = 0
        for (let i = t.from; i <= t.to; i++) if (here?.[i]) there++
        if (there >= (t.to - t.from + 1) * 0.5 && s.slots[mainSlot(s.layout)]?.person !== t.who) add(si, 'talker')
      }
    }
    for (const slot of s.slots) {
      let absent = 0
      for (let k = 0; k < len; k++) {
        const i = s.from + k
        const crop = slot.path[k]
        checked++
        if (!crop) { add(si, 'outside'); continue }
        if (crop.x < -1e-6 || crop.y < -1e-6 || crop.x + crop.w > 1 + 1e-6 || crop.y + crop.h > 1 + 1e-6) add(si, 'outside')
        if (k >= 2) {
          const a = slot.path[k - 2], b = slot.path[k - 1]
          const jx = (crop.x + crop.w / 2) - 2 * (b.x + b.w / 2) + (a.x + a.w / 2)
          const jy = (crop.y + crop.h / 2) - 2 * (b.y + b.h / 2) + (a.y + a.h / 2)
          // (a jump of the crop — a cut with the face it follows — is a cut, not a shake)
          const jumped = Math.abs((crop.x + crop.w / 2) - (b.x + b.w / 2)) > 0.15 || Math.abs((b.x + b.w / 2) - (a.x + a.w / 2)) > 0.15
          // (following real action is fine: the crop may move as abruptly as its person does, never more)
          const own = slot.person != null ? subjectJerk(people, slot.person, i) : null
          if (!jumped && Math.hypot(jx, jy) > Math.max(jerk, own == null ? Infinity : own * 1.1)) add(si, 'shaky')
        }
        if (slot.person != null) {
          if (!people.present.get(slot.person)?.[i]) { absent++; continue }
          if (s.single && people.kinds.get(slot.person)?.[i] === 'g') continue
          const face = people.boxes.get(slot.person)![i]
          // (1 % of the crop's size is the edge of the face box — hair, an ear — and can't be seen)
          if (face && !inside(fitting(inPicture(face), crop), crop, 0.01 * Math.max(crop.w, crop.h))) add(si, 'cutoff')
        } else if (s.people.length > 1 && !s.table) {
          for (const id of s.people) {
            const face = people.present.get(id)?.[i] ? people.boxes.get(id)![i] : null
            if (face && !inside(inPicture(face), crop, 0.01 * Math.max(crop.w, crop.h))) add(si, 'lost')
          }
        }
      }
      // (one person per shot: where they step out, the crop follows whoever's there — not missing)
      if (slot.person != null && absent > len * 0.15 && !s.single) add(si, 'missing')
    }
  })
  return { problems, counts, checked }
}

/** How abruptly the person themself moves at frame i (change of speed of their face, seen in all three frames), else null */
function subjectJerk(people: People, id: number, i: number): number | null {
  const b = people.boxes.get(id)!, k = people.kinds.get(id)!
  if (i < 2 || k[i] !== 'f' || k[i - 1] !== 'f' || k[i - 2] !== 'f' || !b[i] || !b[i - 1] || !b[i - 2]) return null
  const c = (x: FBox) => [x.x + x.w / 2, x.y + x.h / 2]
  const [p, q, r] = [c(b[i - 2]!), c(b[i - 1]!), c(b[i]!)]
  return Math.hypot(r[0] - 2 * q[0] + p[0], r[1] - 2 * q[1] + p[1])
}

/**
 * The crop as one pan at a constant speed (no change of speed at all, so never shaky) through the section,
 * as close as it can be to the planned path, keeping the person's face inside with a little room at every frame.
 * Kept as planned when no such pan exists (they double back, or move further than one pan can follow).
 */
export function steadyPan(s: PlanSection, people: People): PlanSection {
  if (s.slots.length !== 1 || s.slots[0].person == null) return s
  const slot = s.slots[0], path = slot.path, n = path.length, id = slot.person!
  if (n < 3) return s
  // Where the crop's centre may be at each frame for the face to stay inside it (room: 6 % of the crop's width)
  const lo: number[] = [], hi: number[] = []
  for (let k = 0; k < n; k++) {
    const c = path[k], f = people.boxes.get(id)![s.from + k], m = c.w * 0.06
    let a = c.w / 2, b = 1 - c.w / 2
    if (f) { a = Math.max(a, Math.min(1, f.x + f.w) + m - c.w / 2); b = Math.min(b, Math.max(0, f.x) - m + c.w / 2) }
    lo.push(a); hi.push(b)
  }
  // The straight line nearest the planned centres, then nudged into every frame's room (largest miss first)
  const ks = path.map((_, k) => k), cs = path.map((c) => c.x + c.w / 2)
  const mk = (n - 1) / 2, mc = cs.reduce((x, y) => x + y, 0) / n
  let v = ks.reduce((t, k) => t + (k - mk) * (cs[k] - mc), 0) / Math.max(1e-9, ks.reduce((t, k) => t + (k - mk) ** 2, 0))
  let c0 = mc - v * mk
  for (let it = 0; it < 50; it++) {
    let worst = -1, miss = 0
    for (let k = 0; k < n; k++) {
      const x = c0 + v * k, d = x < lo[k] ? lo[k] - x : x > hi[k] ? hi[k] - x : 0
      if (Math.abs(d) > Math.abs(miss)) { miss = d; worst = k }
    }
    if (worst < 0) {
      const out = path.map((c, k) => ({ ...c, x: c0 + v * k - c.w / 2 }))
      return { ...s, slots: [{ ...slot, path: out }] }
    }
    // Pivot about the frame furthest from the miss so the line bends towards the missed frame only
    const pivot = worst > mk ? 0 : n - 1
    const xp = c0 + v * pivot
    v = (c0 + v * worst + miss - xp) / (worst - pivot)
    c0 = xp - v * pivot
  }
  return s
}

/** A section planned again keeps its people, its talker and who sat in which box */
const runOf = (s: PlanSection): Run => ({ from: s.from, to: s.to, people: s.around, talker: s.talker, single: s.single, solo: s.solo, table: s.table, chosen: s.chosen, film: s.film, whole: s.whole, boxes: s.slots.length > 1 ? s.slots.map((x) => x.person!) : undefined })

/** Checks, repairs and checks again */
export function checkAndRepair(sections: PlanSection[], people: People, cast: Cast, opts: SubEditOptions, canvasAR: number): { sections: PlanSection[]; report: CheckReport } {
  const first = check(sections, people, cast, opts)
  let out = [...sections]
  const sa = cast.width / Math.max(1, cast.height)
  for (let round = 0; round < 3; round++) {
    const { problems } = round === 0 ? first : check(out, people, cast, opts)
    if (!problems.size) break
    out = out.map((s, si) => {
      const p = problems.get(si)
      if (!p) return s
      const run = runOf(s)
      // Can't be shown as boxes of their own: everyone together
      if (p.has('duplicate') || p.has('missing')) return section(run, cast, people, canvasAR, sa, 'wide')
      // Cut off or shaky: a looser crop (more room, gentler moves), then everyone together
      if (p.has('cutoff') || p.has('shaky') || p.has('outside') || p.has('lost')) {
        // One person per shot stays one person: only looser (a wide band over one face is never better).
        // Still shaky once loosened (a short shot whose person sweeps across it, the crop already as big as it
        // gets): one steady pan from start to end that keeps them inside, if there is one
        if (s.single) {
          const looser = section(run, cast, people, canvasAR, sa, 'vertical', 1.3 + round * 0.5)
          return round >= 1 && p.has('shaky') && !p.has('cutoff') ? steadyPan(looser, people) : looser
        }
        return round < 2 ? section(run, cast, people, canvasAR, sa, s.layout, 1.25 + round * 0.35) : section(run, cast, people, canvasAR, sa, 'wide', 1.6)
      }
      return s
    })
    // Too-short sections join a neighbour in the same shot
    out = joinShort(out, cast, people, canvasAR, sa, problems)
  }
  const last = check(out, people, cast, opts)
  return { sections: out, report: { checked: first.checked, found: first.counts, left: last.counts } }
}

function joinShort(sections: PlanSection[], cast: Cast, people: People, canvasAR: number, sa: number, problems: Map<number, Set<string>>): PlanSection[] {
  const out: PlanSection[] = []
  sections.forEach((s, si) => {
    const prev = out[out.length - 1]
    if (problems.get(si)?.has('short') && prev) {
      out[out.length - 1] = section({ ...runOf(prev), to: s.to }, cast, people, canvasAR, sa, prev.layout)
    } else out.push(s)
  })
  return out
}

/**
 * What of a face a crop must hold: all of it, or — an extreme close-up, the face (with hair and ears)
 * wider or taller than any crop of this shape can be — its middle 70 %
 */
function fitting(face: FBox, crop: FBox): FBox {
  const wide = face.w > crop.w * 0.98, tall = face.h > crop.h * 0.98
  if (!wide && !tall) return face
  const w = wide ? face.w * 0.7 : face.w, h = tall ? face.h * 0.7 : face.h
  return { x: face.x + (face.w - w) / 2, y: face.y + (face.h - h) / 2, w, h }
}

/** The part of a face inside the picture (a face half out of the frame can only be shown that far) */
function inPicture(b: FBox): FBox {
  const x = Math.max(0, b.x), y = Math.max(0, b.y)
  return { x, y, w: Math.max(0, Math.min(1, b.x + b.w) - x), h: Math.max(0, Math.min(1, b.y + b.h) - y) }
}
