// Copy of mobileR src/editor/subedit/plan.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import { bandShape, centrePath, followPath, groupPath, rectAR, shareInside, slotRects, type Room } from './frame'
import { median, readPeople, type People } from './presence'
import { sameText, textOf, wholeOf, WHOLE_MIN_MS, type Whole, type WholeWhy } from './whole'
import { shotKey } from './shots'
import { turnsIn } from './speaker'
import type { Cast, FBox, PlanSection, PlanSlot, SubEditOptions, ViewLayout } from './types'

/**
 * The plan: the clip cut into sections, each with a layout and a crop per box.
 *
 * In a conversation (a podcast, an interview, a panel):
 *   • 1 person in the shot → vertical on them.
 *   • 2 → split, whoever is talking on top. 3 → trio, whoever is talking in the middle.
 *   • 4 or more → the talker in the middle of a trio with the two beside them; too small for boxes → wide.
 *   • The boxes swap when somebody else really takes over, not for a "yeah" or a laugh.
 *   • Someone talking on and on gets the whole screen after a few seconds, until the next one speaks.
 *   • Not clear who talks (or a voice from outside the picture): everyone in the shot, nobody guessed at.
 * A cutaway (a crowd, someone who's nowhere else in the clip) gets its main subject, never a split of strangers.
 * In a film or vlog cut from shot to shot, a short shot gets one person: the talker, else the main subject;
 * unless two of them talk in it.
 *
 * Otherwise a layout changes only at a camera cut or when someone really comes in or leaves (presence.ts).
 */

/** One person per shot: how long the crop holds on them while they're out of sight before handing over */
const HOLD_MS = 1500

/** A section shorter than this (inside a shot) joins its neighbour; a turn shorter than this is a "yeah", not a turn */
export const MIN_SECTION_MS = 1200
/** Talking on their own this long in a shot gets them the whole screen… */
export const SOLO_AFTER_MS = 5000
/** …when at least this much of it is left */
const SOLO_MIN_MS = 2500
/** With four or more, a face smaller than this (source pixels) is too small for a box of its own */
const BOX_FACE_PX = 70

export function layoutFor(count: number): ViewLayout {
  return count <= 1 ? 'vertical' : count === 2 ? 'split' : count === 3 ? 'trio' : 'wide'
}

/** Which box of a layout is the talker's: the top one of a split, the middle one of a trio */
export const mainSlot = (layout: ViewLayout) => (layout === 'trio' ? 1 : 0)

export interface Run {
  from: number
  to: number
  /** Everyone in the shot */
  people: number[]
  /** Who has the floor */
  talker?: number | null
  /** The whole screen for the talker */
  solo?: boolean
  /** Four or more, too small for boxes of their own: the whole picture */
  table?: boolean
  /** One person on purpose (film, a cutaway) */
  single?: boolean
  /** The person chose who this shot follows (followed wherever they're seen, in focus or not) */
  chosen?: boolean
  /** The order the people had in the boxes just before, so only those who must move do */
  boxes?: number[]
  /** Film style: a single crop is never tighter than the whole frame's height */
  film?: boolean
  /** Film style: the whole picture for a title or people spread too wide for one crop (whole.ts) */
  whole?: WholeWhy
}

/** In a film or vlog, a shot shorter than this gets one person */
export const FAST_CUT_MS = 4000

export function plan(cast: Cast, opts: SubEditOptions, canvasAR: number): { sections: PlanSection[]; people: People } {
  const people = readPeople(cast, opts)
  const minFrames = Math.max(1, Math.round((MIN_SECTION_MS / 1000) * cast.fps))
  const style = opts.style ?? 'auto'
  const film = style === 'film' || (style === 'auto' && looksLikeFilm(cast, people))
  const runs: Run[] = []
  // Film: shots better shown whole (a title, people spread too wide), judged against a full-height vertical crop
  const text = film ? textOf(cast) : new Map()
  const frameAR = cast.width / Math.max(1, cast.height / (cast.picture?.[3] ?? 1))
  const cropW = Math.min(1, canvasAR / frameAR)  // a full-height vertical crop of the whole frame (fix 4), across the picture
  const wholes: (Whole | null)[] = people.shots.map(([a, b]) => (film && canvasAR <= 1 ? wholeOf(a, b, cast, people, text, cropW) : null))
  // A shot too short for a whole picture between two that show the same text (a credit card split by a false cut) joins them
  for (let k = 1; k + 1 < people.shots.length; k++) {
    const [a, b] = people.shots[k], p = wholes[k - 1], n = wholes[k + 1]
    if (wholes[k] || p?.why !== 'title' || n?.why !== 'title' || ((b - a + 1) * 1000) / cast.fps >= WHOLE_MIN_MS) continue
    if (!sameText(...people.shots[k - 1], ...people.shots[k + 1], text, cropW)) continue
    wholes[k] = { why: 'title', from: a, to: b }
    p.to = people.shots[k - 1][1]; n.from = people.shots[k + 1][0]
  }
  // Who had the floor last (kept through a pause or a listener's shot)
  let floor: number | null = null

  for (let k = 0; k < people.shots.length; k++) {
    const [a, b] = people.shots[k]
    // Chosen by the person: this shot follows them, or is the whole picture
    const mine = opts.shots?.[shotKey(people.shotStart[people.shotOf[a]])]
    if (mine === 'wide') { runs.push({ from: a, to: b, people: [], table: true, chosen: true }); continue }
    if (mine != null && people.boxes.has(mine)) { runs.push({ from: a, to: b, people: [mine], single: true, chosen: true }); continue }
    // (in a film's short shots a line is short too)
    const turns = turnsOf(a, b, people, Math.round(cast.fps * 0.8))
    if (opts.only == null && film) {
      const talkers = new Set(turns.map((t) => t.who).filter((w) => w != null))
      const short = ((b - a + 1) * 1000) / cast.fps < FAST_CUT_MS
      if (style === 'film' || (short && talkers.size < 2)) {
        const w = wholes[k]
        if (w) {
          // (where the text ends before a late cut, or starts after a missed one, the rest of the shot is cropped)
          if (w.from > a) runs.push(...absorbShort(singleRuns(a, w.from - 1, people, opts, minFrames), minFrames))
          const all = people.ids.filter((id) => { for (let i = w.from; i <= w.to; i++) if (people.present.get(id)![i]) return true; return false })
          runs.push({ from: w.from, to: w.to, people: all, table: true, whole: w.why })
          if (w.to < b) runs.push(...absorbShort(singleRuns(w.to + 1, b, people, opts, minFrames), minFrames))
          continue
        }
        runs.push(...absorbShort(singleRuns(a, b, people, opts, minFrames), minFrames)); continue
      }
    }
    // A whole table, too small for boxes: everyone, all through the shot
    if (opts.only == null && tableful(a, b, cast, people)) {
      runs.push({ from: a, to: b, people: people.ids.filter((id) => { for (let i = a; i <= b; i++) if (people.present.get(id)![i]) return true; return false }), table: true })
      continue
    }
    // Who is in the shot at each frame
    let there: Run[] = []
    for (let i = a; i <= b; i++) {
      const who = people.ids.filter((id) => people.present.get(id)![i] && (opts.only == null || id === opts.only)).sort((x, y) => x - y)
      const last = there[there.length - 1]
      if (last && same(last.people, who)) last.to = i
      else there.push({ from: i, to: i, people: who })
    }
    there = absorbShort(there, minFrames)
    // A cutaway: only faces that are nowhere else in the clip
    if (opts.only == null && people.main.size > 0 && there.some((r) => r.people.length > 0) && !there.some((r) => r.people.some((id) => people.main.has(id)))) {
      runs.push(...singleRuns(a, b, people, opts, minFrames)); continue
    }
    // Each stretch by who has the floor, then someone talking on and on on their own
    for (const r of there) {
      if (r.people.length < 2) { runs.push(r); if (r.people.length) floor = turnsOf(r.from, r.to, people, minFrames, r.people).at(-1)?.who ?? floor; continue }
      for (const t of turnsOf(r.from, r.to, people, minFrames, r.people)) {
        const who: number | null = t.who ?? (floor != null && r.people.includes(floor) ? floor : null)
        const run: Run = { from: t.from, to: t.to, people: r.people, talker: who }
        if (t.who != null) floor = t.who
        runs.push(...(opts.follow === 'talking' && t.who != null && roomAlone(run, people, cast) ? soloPart(run, cast.fps) : [run]))
      }
    }
  }

  const sa = cast.width / Math.max(1, cast.height)
  const sections: PlanSection[] = []
  for (const r of runs) {
    if (film) r.film = true
    // Within a shot only the people who must change boxes do
    const prev = sections[sections.length - 1]
    if (prev && people.shotOf[prev.to] === people.shotOf[r.from]) r.boxes = prev.slots.length > 1 ? prev.slots.map((s) => s.person!) : runsBoxes(sections, people, r)
    sections.push(section(r, cast, people, canvasAR, sa))
  }
  return { sections, people }
}

/** The boxes last used in this shot before someone had the whole screen */
function runsBoxes(sections: PlanSection[], people: People, r: Run): number[] | undefined {
  for (let i = sections.length - 1; i >= 0 && people.shotOf[sections[i].to] === people.shotOf[r.from]; i--) {
    if (sections[i].slots.length > 1) return sections[i].slots.map((s) => s.person!)
  }
  return undefined
}

/**
 * The stretch [a, b] by who has the floor: pauses belong to whoever spoke before, and anything shorter
 * than a real turn (a "yeah", a laugh, a word finished after a cut) to the turns around it
 */
export function turnsOf(a: number, b: number, people: People, min: number, among?: number[]): { who: number | null; from: number; to: number }[] {
  const who = people.talking.who
  const turns = turnsIn(who, a, b).map((t) => (t.who != null && among && !among.includes(t.who) ? { ...t, who: null } : t))
  type T = (typeof turns)[number]
  const join = (v: T[]) => v.reduce<T[]>((acc, t) => {
    const last = acc[acc.length - 1]
    if (last && (last.who === t.who || t.who == null)) last.to = t.to
    else if (last && last.who == null) { last.who = t.who; last.to = t.to }
    else acc.push({ ...t })
    return acc
  }, [])
  // How long they really talk in it (a turn's pauses don't make it a turn)
  const spoken = (t: T) => { let c = 0; for (let i = t.from; i <= t.to; i++) if (who[i] === t.who) c++; return c }
  let out = join(turns)
  while (out.length > 1) {
    let k = -1, least = min
    out.forEach((t, i) => { const n = Math.min(spoken(t), t.to - t.from + 1); if (n < least) { least = n; k = i } })
    if (k < 0) break
    // (to the turn before it, unless it opens the stretch)
    if (k > 0) out[k - 1].to = out[k].to
    else out[1].from = out[0].from
    out.splice(k, 1)
    out = join(out)
  }
  return out
}

/** Is there room round the talker to fill the screen with them and stay crisp? (Not in a small tile of a video call) */
function roomAlone(r: Run, people: People, cast: Cast): boolean {
  const room = roomOf(r.talker!, r.people, people, r)
  return !room || median(room.bottom.map((b, i) => b - room.top[i])) >= sharpest('vertical', { x: 0, y: 0, w: 1, h: 1 }, cast.height) * 0.95
}

/** Someone talking on and on: the others' boxes go after SOLO_AFTER_MS */
function soloPart(r: Run, fps: number): Run[] {
  const after = Math.round((SOLO_AFTER_MS / 1000) * fps), least = Math.round((SOLO_MIN_MS / 1000) * fps)
  if (r.to - r.from + 1 < after + least) return [r]
  return [{ ...r, to: r.from + after - 1 }, { ...r, from: r.from + after, solo: true }]
}

/**
 * A film or vlog, rather than a conversation? In a conversation the talker is on screen most of the time
 * and the cameras come back to the same few views; a film cuts on to new ones, its voices often off screen.
 * (Measured: podcasts and panels 0.67–1 and 0.56–0.93, a film 0.27 and 0.22.)
 */
export function looksLikeFilm(cast: Cast, people: People): boolean {
  if (people.shots.length < 4) return false
  if (median(people.shots.map(([a, b]) => ((b - a + 1) * 1000) / cast.fps)) >= FAST_CUT_MS) return false
  let voiced = 0, seen = 0
  cast.frames.forEach((_, i) => { if ((cast.voice[i] ?? 0) >= 0.12) { voiced++; if (people.talking.who[i] != null) seen++ } })
  const views = people.shots.map(([a, b]) => ({
    len: b - a + 1,
    who: people.ids.flatMap((id) => {
      const x: number[] = [], h: number[] = []
      for (let i = a; i <= b; i++) { const q = people.boxes.get(id)![i]; if (q && people.present.get(id)![i]) { x.push(q.x + q.w / 2); h.push(q.h) } }
      return x.length > (b - a + 1) / 2 ? [{ id, x: median(x), h: median(h) }] : []
    }),
  })).filter((v) => v.who.length)
  type V = (typeof views)[number]
  const alike = (s: V, t: V) => s.who.length === t.who.length && s.who.every((w) => t.who.some((v) => v.id === w.id && Math.abs(v.x - w.x) < 0.08 && v.h / w.h < 1.35 && w.h / v.h < 1.35))
  let again = 0, all = 0
  views.forEach((s, i) => { all += s.len; if (views.some((t, j) => j !== i && alike(s, t))) again += s.len })
  const talkerShown = voiced ? seen / voiced : 0, returning = all ? again / all : 0
  return talkerShown < 0.5 && returning < 0.45
}

/**
 * One person for a shot: its main subject — the one to look at most (big, in focus, where the eye goes,
 * near the middle) over the shot — or, with "who's talking", whoever talks.
 */
function singleRuns(a: number, b: number, people: People, opts: SubEditOptions, min: number): Run[] {
  const len = b - a + 1
  const there = people.ids.filter((id) => {
    let c = 0
    for (let i = a; i <= b; i++) if (people.present.get(id)![i]) c++
    return c >= len * 0.3
  })
  if (!there.length) return [{ from: a, to: b, people: [], single: true }]
  const score = (id: number) => {
    let s = 0
    for (let i = a; i <= b; i++) if (people.present.get(id)![i]) s += people.weight.get(id)![i]
    return s / len
  }
  const main = [...there].sort((x, y) => score(y) - score(x))[0]
  if (opts.follow !== 'talking' || there.length < 2) return [{ from: a, to: b, people: [main], single: true }]
  return turnsOf(a, b, people, Math.min(min, Math.ceil(len / 3)), there).map((t) => ({ from: t.from, to: t.to, people: [t.who ?? main], talker: t.who, single: true }))
}

/** Short stretches inside a shot join the longer neighbour (a whole short shot stays itself) */
function absorbShort(runs: Run[], min: number): Run[] {
  const out = [...runs]
  let changed = true
  while (changed && out.length > 1) {
    changed = false
    for (let i = 0; i < out.length; i++) {
      const r = out[i]
      if (r.to - r.from + 1 >= min) continue
      const prev = out[i - 1], next = out[i + 1]
      const into = !prev ? next : !next ? prev : prev.to - prev.from >= next.to - next.from ? prev : next
      into.from = Math.min(into.from, r.from); into.to = Math.max(into.to, r.to)
      out.splice(i, 1)
      changed = true
      break
    }
  }
  // Neighbours that now show the same people become one
  return out.reduce<Run[]>((acc, r) => {
    const last = acc[acc.length - 1]
    if (last && same(last.people, r.people) && last.talker === r.talker && last.solo === r.solo && last.single === r.single) last.to = r.to
    else acc.push({ ...r })
    return acc
  }, [])
}

function same(a: number[], b: number[]) { return a.length === b.length && a.every((x, i) => x === b[i]) }

/**
 * Who sits in which box: the talker in the main one (top of a split, middle of a trio). At the start of
 * a shot the others go left to right in the picture → top to bottom; within a shot they stay where they
 * were, and only the new talker and whoever was in the main box change places.
 */
function arrange(shown: number[], layout: ViewLayout, talker: number | null | undefined, before: number[] | undefined): number[] {
  const main = mainSlot(layout)
  const kept = before && before.length === shown.length && shown.every((id) => before.includes(id))
  const out = kept ? [...before!] : [...shown]
  if (talker == null || !out.includes(talker)) return out
  const at = out.indexOf(talker)
  if (kept) { out[at] = out[main]; out[main] = talker; return out }
  out.splice(at, 1); out.splice(main, 0, talker)
  return out
}

/** A stretch's layout, boxes and crops */
export function section(r: Run, cast: Cast, people: People, canvasAR: number, sa: number, force?: ViewLayout, looser = 1): PlanSection {
  const frames = cast.frames
  const atCut = r.from === 0 || people.shotOf[r.from] !== people.shotOf[r.from - 1]
  // A section at a camera cut starts on the cut's own frame; one ending at a cut ends there
  const startMs = atCut && r.from > 0 ? people.shotStart[people.shotOf[r.from]] : frames[r.from].t
  const nextIsCut = r.to + 1 < frames.length && people.shotOf[r.to + 1] !== people.shotOf[r.to]
  const endMs = r.to + 1 >= frames.length ? cast.endMs : nextIsCut ? people.shotStart[people.shotOf[r.to + 1]] : frames[r.to + 1].t
  // Everyone, left to right in the picture
  const everyone = [...r.people].sort((x, y) => centreX(people, x, r) - centreX(people, y, r))
  const len = r.to - r.from + 1
  const base = { startMs, endMs, from: r.from, to: r.to, atCut, people: everyone, around: everyone, talker: r.talker ?? null, single: r.single, solo: r.solo, ...(r.chosen ? { chosen: true } : {}), ...(r.film ? { film: true } : {}), ...(r.whole ? { whole: r.whole } : {}) }
  const facesOf = (id: number) => {
    const own = people.boxes.get(id)!.slice(r.from, r.to + 1)
    if (!r.single) return own
    // One person for the shot. Missing for a moment (a turn of the head, a fast move): the crop holds on
    // them. Gone for longer than HOLD_MS: the most worth-watching face there carries the crop.
    const hold = Math.round((HOLD_MS / 1000) * cast.fps)
    let last = -Infinity
    return own.map((b, k) => {
      const i = r.from + k
      if (b && (r.chosen || people.present.get(id)![i])) { last = k; return b }
      if (k - last <= hold) return null
      const others = people.ids.filter((o) => people.present.get(o)![i] && people.boxes.get(o)![i])
      if (!others.length || r.chosen) return b
      const best = others.sort((x, y) => people.weight.get(y)![i] - people.weight.get(x)![i])[0]
      return people.boxes.get(best)![i]
    })
  }

  if (r.table) {
    const rect = slotRects('wide', canvasAR, sa)[0]
    return { ...base, layout: 'wide', table: true, slots: [{ rect, person: null, path: centrePath(len, rectAR(rect, canvasAR), sa) }] }
  }
  if (!everyone.length) {
    const rect = slotRects('vertical', canvasAR)[0]
    return { ...base, layout: 'vertical', slots: [{ rect, person: null, path: centrePath(len, rectAR(rect, canvasAR), sa) }] }
  }

  // Who gets a box
  const solo = r.solo && r.talker != null
  let shown = solo ? [r.talker!] : everyone
  if (shown.length > 3) shown = besideTalker(everyone, r, people)
  // Someone listed here whose face is never seen in these frames has nothing to frame (their crop's path was empty,
  // and planning threw): no box for them, unless they're all there is
  const framed = shown.filter((id) => facesOf(id).some((b) => b))
  if (framed.length) shown = framed
  let layout: ViewLayout = force ?? layoutFor(shown.length)
  if (force === 'vertical' && shown.length > 1) shown = [r.talker ?? shown[0]]
  if ((layout === 'split' && shown.length !== 2) || (layout === 'trio' && shown.length !== 3)) layout = layoutFor(shown.length)

  if (layout !== 'wide') {
    const order = shown.length > 1 ? arrange(shown, layout, r.talker, r.boxes) : shown
    const rects = slotRects(layout, canvasAR)
    const slots: PlanSlot[] = rects.map((rect, k) => ({
      rect, person: order[k],
      path: followPath(facesOf(order[k]), layout, rectAR(rect, canvasAR), sa, cast.fps, looser, roomOf(order[k], everyone, people, r), r.film && layout === 'vertical' ? FULL_HEIGHT : sharpest(layout, rect, cast.height)),
    }))
    const shownHere = shown.length > 1 ? shown : undefined
    // Too close to frame apart: some box would show another person's face too
    if (!shownHere || force || !tooClose(slots, shown, people, r)) return { ...base, people: shownHere ?? shown, layout, slots }
    // Side by side close enough to share the whole screen: both, together (nothing's cut and no bands)
    const rect = slotRects('vertical', canvasAR)[0]
    const groups = groupsOf(shown, people, r)
    const full = rectAR(rect, canvasAR)
    if (everyone.length === shown.length && fitsTogether(groups, full, sa)) return { ...base, layout: 'vertical', slots: [{ rect, person: null, path: groupPath(groups, full, sa, cast.fps, r.film ? FULL_HEIGHT : 0) }] }
    layout = 'wide'
  }
  const groups = groupsOf(everyone, people, r)
  const bandAR = bandShape(groups, sa)
  const rect = slotRects('wide', canvasAR, bandAR)[0]
  return { ...base, layout: 'wide', slots: [{ rect, person: null, path: groupPath(groups, rectAR(rect, canvasAR), sa, cast.fps) }] }
}

const groupsOf = (ids: number[], people: People, r: Run) =>
  Array.from({ length: r.to - r.from + 1 }, (_, k) => ids.map((id) => people.boxes.get(id)![r.from + k]).filter((b): b is FBox => !!b))

/** Do these faces (with room round them) fit in a crop of this shape, practically always? */
function fitsTogether(groups: FBox[][], ar: number, sa: number): boolean {
  const w = Math.min(1, ar / sa)
  let ok = 0, all = 0
  for (const g of groups) if (g.length) { all++; if ((Math.max(...g.map((f) => f.x + f.w)) - Math.min(...g.map((f) => f.x))) * 1.12 <= w) ok++ }
  return all > 0 && ok / all > 0.97
}

/** A shot of four or more whose faces are too small for boxes (counted by bodies too: tiny faces get missed) */
function tableful(a: number, b: number, cast: Cast, people: People): boolean {
  if (((b - a + 1) * 1000) / cast.fps < TABLE_MS) return false
  const seen = people.ids.filter((id) => { let c = 0; for (let i = a; i <= b; i++) if (people.boxes.get(id)![i]) c++; return c >= (b - a + 1) * 0.3 })
  const bodies = median(cast.frames.slice(a, b + 1).map((f) => f.n ?? 0))
  if (Math.max(seen.length, bodies) < 4) return false
  const size = (id: number) => median(people.boxes.get(id)!.slice(a, b + 1).filter((x): x is FBox => !!x).map((x) => x.h)) * cast.height
  return !seen.length || Math.max(...seen.map(size)) < BOX_FACE_PX
}
/** Shorter than this it's a glimpse of a crowd, not a table to show */
const TABLE_MS = 1400

/** Four or more: the talker and the two who sit beside them (nobody talking: the three most worth watching) */
function besideTalker(order: number[], r: Run, people: People): number[] {
  const t = r.talker
  if (t == null || !order.includes(t)) {
    const weight = (id: number) => { let s = 0; for (let i = r.from; i <= r.to; i++) if (people.present.get(id)![i]) s += people.weight.get(id)![i]; return s }
    const top = [...order].sort((a, b) => weight(b) - weight(a)).slice(0, 3)
    return order.filter((id) => top.includes(id))
  }
  // (those beside them before keep their boxes while the talker's still among them)
  if (r.boxes?.length === 3 && r.boxes.includes(t) && r.boxes.every((id) => order.includes(id))) return order.filter((id) => r.boxes!.includes(id))
  const from = Math.min(order.length - 3, Math.max(0, order.indexOf(t) - 1))
  return order.slice(from, from + 3)
}

/**
 * Film style: a vertical crop holds the whole height (the frame's, bars and all: see index.ts), so it is only ever
 * enlarged as much as a 9:16 crop of the frame must be (1.78× from 16:9). Zooming in to frame someone tighter
 * cut hair and lost what they were doing (the stone in her hands); the rejected bar crop (d50f988) was 2.55×.
 */
export const FULL_HEIGHT = 1
/** The least a crop may hold (share of the picture's height): never enlarged more than about 3×, so it stays crisp */
function sharpest(layout: ViewLayout, rect: FBox, sourceH: number): number {
  const most = layout === 'vertical' ? 0.7 : layout === 'split' ? 0.4 : 0.28
  return Math.min(most, (rect.h * 1920) / 3 / Math.max(1, sourceH))
}

/**
 * Where a person may be framed: up to halfway to the faces of the people beside them, and not
 * into the tile of someone right above or below (a video call)
 */
function roomOf(id: number, order: number[], people: People, r: Run): Room | undefined {
  if (order.length < 2) return undefined
  const room: Room = { lo: [], hi: [], top: [], bottom: [] }
  const mine = people.boxes.get(id)!
  for (let i = r.from; i <= r.to; i++) {
    const f = mine[i]
    let lo = 0, hi = 1, top = 0, bottom = 1
    for (const o of order) {
      const g = people.boxes.get(o)![i]
      if (!f || !g || o === id) continue
      const right = g.x - (f.x + f.w), left = f.x - (g.x + g.w)
      if (stacked(f, g)) {
        if (g.y > f.y) bottom = Math.min(bottom, g.y - 0.35 * g.h); else top = Math.max(top, f.y - 0.35 * f.h)
      } else if (g.x > f.x) hi = Math.min(hi, f.x + f.w + Math.max(0, right) * BESIDE)
      else lo = Math.max(lo, f.x - Math.max(0, left) * BESIDE)
    }
    room.lo.push(lo); room.hi.push(hi); room.top.push(top); room.bottom.push(bottom)
  }
  return room
}
/** How far into the gap between two faces each one's box may reach */
const BESIDE = 0.5

/** One above the other rather than side by side */
function stacked(a: FBox, b: FBox): boolean {
  const across = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w)) / ((a.w + b.w) / 2)
  const down = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h)) / ((a.h + b.h) / 2)
  return down > 0.5 && down > across
}

function centreX(people: People, id: number, r: Run): number {
  const xs: number[] = []
  for (let i = r.from; i <= r.to; i++) { const b = people.boxes.get(id)![i]; if (b) xs.push(b.x + b.w / 2) }
  return median(xs)
}

/**
 * True when, for a good part of the section, people sit so close (faces under half a face apart)
 * that each box would be cramped round its face, or a box's crop holds most of someone else's face
 */
function tooClose(slots: PlanSlot[], order: number[], people: People, r: Run): boolean {
  let near = 0, frames = 0
  for (let i = r.from; i <= r.to; i++) {
    const faces = order.map((id) => people.boxes.get(id)![i])
    if (faces.some((f) => !f)) continue
    frames++
    if (faces.some((f, k) => faces.slice(k + 1).some((g) => !stacked(f!, g!) && Math.max(f!.x, g!.x) - Math.min(f!.x + f!.w, g!.x + g!.w) < 0.5 * ((f!.w + g!.w) / 2)))) near++
  }
  if (frames > 0 && near / frames > 0.3) return true
  let bad = 0, all = 0
  for (let k = 0; k <= r.to - r.from; k++) {
    for (const s of slots) {
      for (const other of order) {
        if (other === s.person) continue
        const face = people.boxes.get(other)![r.from + k]
        if (!face) continue
        all++
        if (shareInside(face, s.path[k]) > 0.5) bad++
      }
    }
  }
  return all > 0 && bad / all > 0.3
}
