// Copy of mobileR src/editor/subedit/auto.ts @ f258f53 (scripts/sync-subedit.mjs), with TWO WEBSITE CHANGES (31 Dec 2026, owner: hands resting together are no namaste; a speaker facing the guest all shot is no turn; marked below, sent to Raj). KEEP IN STEP: change it in mobileR, never here.
import type { People } from './presence'
import type { AutoReason, Cast, CastSighting, FBox, ManualCutaway, PlanSection, SubEditOptions } from './types'

/**
 * Automatic cutaways: while the plan shows the speaker alone, a second or two on the person beside them when
 *   - they fold their hands (namaste, thanks) or raise a hand (Apple's body pose: wrists together with the forearms up;
 *     crossed arms have them level, hands clasped low have them down),
 *   - the crowd claps, laughs or cheers (Apple's sound classifier): the guest who reacts (hands, then a smile), else the
 *     one the shot is most about after the speaker,
 *   - the speaker, talking, turns to them for a while (talking about them).
 * Then back to the plan as it was. Only people the shot is about are taken: a face at least about half the speaker's
 * size, seen through much of the shot (never the background, never a poster). Never straight after a camera cut, never
 * too near the shot's end, and the speaker keeps the screen for a while between two. Placed like a tapped cutaway
 * (cutaway.ts), so the crop is a still one on the whole head and every other frame stays as planned.
 */

/** How long a cutaway lasts (a gesture's: as long as the gesture, within MIN_MS…MAX_MS) */
const AUTO_MS = 1500, MIN_MS = 1200, MAX_MS = 2200
/** The speaker keeps the screen at least this long before and after a cutaway (an editor cuts away now and then, not all
 *  the time): less around a clear reaction (hands, the crowd) than around the speaker merely turning */
const GAP_MS: Record<AutoReason, number> = { hands: 4000, raised: 4000, crowd: 4000, turn: 8000 }
/** Not within this long after a camera cut (two cuts in a blink), and only with this much of the shot left */
const AFTER_CUT_MS = 800, LEFT_MS = 1000
/** Someone the shot is about: their face at least this tall beside the speaker's, seen this share of the shot, level
 *  with the speaker (face centres within this many of the speaker's face heights: a face printed on the backdrop above
 *  them is not), not far softer (sharpness at least this share of the speaker's: the backdrop is out of focus), and
 *  somewhere the eye goes (Vision's attention at least this: a blurred head in the foreground is not) */
const BIG = 0.5, SEEN = 0.4, LEVEL = 0.6, SOFT = 0.03, LOOKED_AT = 0.1
/** A shot of the audience or the whole hall (faces this small, share of the picture's height): no cutaways in it */
const MIN_FACE = 0.09
/** Folded hands: wrists this near (shoulder widths), forearms lifted this much; a raised hand (a wave): this far above
 *  the shoulders, about head height (a microphone held to the mouth is lower) */
const FOLDED_APART = 0.5, FOLDED_LIFT = 0.25, RAISED_UP = 0.8
/** WEBSITE CHANGE (31 Dec 2026): hands resting together, not a gesture: the guest's hands seen in at least this share of
 *  the shot's hand readings, their usual (median) wrists this near (shoulder widths) with the forearms lifted as folded */
const RESTING_SEEN = 0.4, RESTING_APART = 0.75
/** Readings of one gesture belong together this near in time; a gesture needs two readings */
const GESTURE_JOIN_MS = 1500
/** The crowd: applause, clapping, laughter or cheering at least this sure */
const CROWD = 0.5
/** A smile that stands out: this much above the person's usual (face heights ×100) */
const SMILE_UP = 0.8
/** Turned to someone: the head at least this far round towards them, this long, while talking; one such a shot this often */
const TURN_DEG = 18, TURN_MS = 1500, TURN_EVERY_MS = 15000
/** A cutaway the person placed: none automatic this near it */
const NEAR_MANUAL_MS = 3000
const PRIORITY: Record<AutoReason, number> = { hands: 4, raised: 3, crowd: 2, turn: 1 }

interface Moment { atMs: number; endMs: number; who: number; reason: AutoReason }

export function autoCutaways(sections: PlanSection[], cast: Cast, people: People, opts: SubEditOptions, manual: ManualCutaway[] = []): ManualCutaway[] {
  if (opts.autoCutaways === false || !cast.frames.length || !sections.length) return []
  const n = cast.frames.length
  const t = (i: number) => cast.frames[i].t
  // who the plan shows alone at each frame (null: a split, the wide view, a cutaway, nobody), and the crop
  const alone: (number | null)[] = new Array(n).fill(null)
  const crop: (FBox | null)[] = new Array(n).fill(null)
  for (const s of sections) {
    const one = s.layout === 'vertical' && s.slots.length === 1 && !s.cutaway ? s.slots[0].person : null
    for (let i = s.from; i <= s.to && i < n; i++) { alone[i] = one; crop[i] = one != null ? s.slots[0].path[i - s.from] ?? null : null }
  }
  // Too near the speaker for a cutaway of its own: a crop on this face (as wide as the plan's) would have the speaker's
  // face in it too, or it is where the crop is looking (the reading's person numbers can swap between faces for a moment)
  const onScreen = (i: number, f: FBox) => {
    const c = crop[i], hostBox = alone[i] != null ? box(alone[i]!, i) : null
    const mid = f.x + f.w / 2, half = c ? c.w / 2 : 1.2 * f.w
    if (hostBox && Math.abs(hostBox.x + hostBox.w / 2 - mid) < half + hostBox.w / 2) return true
    return !!c && Math.abs(c.x + c.w / 2 - mid) < 0.3 * c.w
  }
  const box = (id: number, i: number) => people.boxes.get(id)?.[i] ?? null
  const face = (id: number, i: number) => (people.kinds.get(id)?.[i] === 'f' ? box(id, i) : null)
  const sight = (id: number, i: number): CastSighting | null => {
    const b = box(id, i)
    return b ? cast.frames[i].s.find((s) => Math.abs(s.x - b.x) < 1e-3 && Math.abs(s.y - b.y) < 1e-3) ?? null : null
  }
  const excluded = new Set(opts.exclude)
  const moments: Moment[] = []

  for (let shot = 0; shot < people.shots.length; shot++) {
    const [a, b] = people.shots[shot]
    const hosts = new Set<number>()
    for (let i = a; i <= b; i++) if (alone[i] != null) hosts.add(alone[i]!)
    if (!hosts.size) continue
    const heights = (id: number) => { const h: number[] = []; for (let i = a; i <= b; i++) { const f = face(id, i); if (f) h.push(f.h) } return h }
    const median = (v: number[]) => (v.length ? [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)] : 0)
    const middles = (id: number) => { const v: number[] = []; for (let i = a; i <= b; i++) { const f = face(id, i); if (f) v.push(f.y + f.h / 2) } return v }
    const sharps = (id: number) => { const v: number[] = []; for (let i = a; i <= b; i++) { const s = sight(id, i); if (s?.k === 'f' && s.q != null) v.push(s.q) } return v }
    const main = [...hosts].sort((x, y) => heights(y).length - heights(x).length)[0]
    const hostH = median(heights(main)), hostY = median(middles(main)), hostQ = median(sharps(main))
    if (hostH < MIN_FACE) continue
    const looks = (id: number) => { const v: number[] = []; for (let i = a; i <= b; i++) { const s = sight(id, i); if (s?.k === 'f' && s.a != null) v.push(s.a) } return v }
    // the people this shot is about, besides the speaker: big, level with them, in focus, there most of the shot
    const guests = people.ids.filter((id) => {
      if (excluded.has(id) || (hosts.size === 1 && hosts.has(id))) return false
      const h = heights(id), q = sharps(id), seen = looks(id)
      return h.length >= SEEN * (b - a + 1) && median(h) >= Math.max(MIN_FACE, BIG * hostH) && Math.abs(median(middles(id)) - hostY) <= LEVEL * hostH &&
        !(hostQ > 0 && q.length && median(q) < SOFT * hostQ) && !(seen.length >= 3 && median(seen) < LOOKED_AT)
    })
    if (!guests.length) continue
    const rank = new Map(guests.map((id) => [id, median(heights(id)) * heights(id).length] as const))
    guests.sort((x, y) => rank.get(y)! - rank.get(x)!)
    const usualSmile = new Map(guests.map((id) => {
      const v: number[] = []
      for (let i = a; i <= b; i++) { const s = sight(id, i); if (s?.k === 'f' && s.sm != null) v.push(s.sm) }
      return [id, median(v)] as const
    }))

    // 1. Hands: folded (namaste, thanks) or raised, each reading given to the guest whose face is just above those shoulders
    const handsOf = (i: number, x: number, sy: number, sw: number) => {
      let who: number | null = null, best = Infinity
      for (const id of guests) {
        const f = box(id, i)
        if (!f) continue
        const dx = Math.abs(f.x + f.w / 2 - x), below = sy - (f.y + f.h)
        if (dx < 0.5 * sw && below > -0.2 * sw && below < 1.2 * sw && dx < best) { best = dx; who = id }
      }
      return who
    }
    // WEBSITE CHANGE (owner, 31 Dec 2026; sent to Raj for mobileR): a guest who sits the shot through with the fingers
    // clasped at the chest is resting, not folding the hands: their usual pose already reads as folded, so it is no gesture
    const resting = new Set<number>()
    {
      let handFrames = 0
      const seenIn = new Map<number, Set<number>>(), apartOf = new Map<number, number[]>(), liftOf = new Map<number, number[]>()
      for (let i = a; i <= b; i++) {
        const rows = cast.frames[i].hp
        if (rows == null) continue
        handFrames++
        for (const [x, sy, sw, apart, lift] of rows) {
          if (apart < 0) continue
          const who = handsOf(i, x, sy, sw)
          if (who == null) continue
          if (!seenIn.has(who)) { seenIn.set(who, new Set()); apartOf.set(who, []); liftOf.set(who, []) }
          seenIn.get(who)!.add(i); apartOf.get(who)!.push(apart); liftOf.get(who)!.push(lift)
        }
      }
      for (const [who, frames] of seenIn) {
        if (frames.size >= RESTING_SEEN * handFrames && median(apartOf.get(who)!) < RESTING_APART && median(liftOf.get(who)!) >= FOLDED_LIFT) resting.add(who)
      }
    }
    const readings: { i: number; who: number; reason: AutoReason }[] = []
    for (let i = a; i <= b; i++) {
      for (const row of cast.frames[i].hp ?? []) {
        const [x, sy, sw, apart, lift, up] = row
        const raised = up >= RAISED_UP
        const folded = apart >= 0 && apart < FOLDED_APART && lift >= FOLDED_LIFT
        if (!folded && !raised) continue
        const who = handsOf(i, x, sy, sw)
        // (a guest who is talking then is a speaker with a microphone, not someone reacting)
        if (who == null || people.talking.who[i] === who) continue
        if (!raised && resting.has(who)) continue
        readings.push({ i, who, reason: folded && !resting.has(who) ? 'hands' : 'raised' })
      }
    }
    for (const id of guests) {
      const mine = readings.filter((r) => r.who === id)
      let k = 0
      while (k < mine.length) {
        let e = k
        while (e + 1 < mine.length && t(mine[e + 1].i) - t(mine[e].i) <= GESTURE_JOIN_MS) e++
        if (e > k) {
          const run = mine.slice(k, e + 1)
          moments.push({ atMs: t(run[0].i), endMs: t(run[e - k].i), who: id, reason: run.some((r) => r.reason === 'hands') ? 'hands' : 'raised' })
        }
        k = e + 1
      }
    }

    // 2. The crowd: the guest who reacts most then (hands, a smile above their usual), else the one the shot is most about
    const rows = (cast.crowd ?? []).filter((r) => r[0] >= t(a) && r[0] <= t(b))
    for (let k = 0; k < rows.length; k++) {
      if (Math.max(rows[k][1], rows[k][2], rows[k][3], rows[k][4]) < CROWD) continue
      let e = k
      while (e + 1 < rows.length && Math.max(rows[e + 1][1], rows[e + 1][2], rows[e + 1][3], rows[e + 1][4]) >= CROWD) e++
      const from = rows[k][0], to = rows[e][0] + 1000
      const handsThen = moments.find((m) => m.reason !== 'crowd' && m.reason !== 'turn' && guests.includes(m.who) && m.atMs <= to + 1500 && m.endMs >= from - 1500)
      let who = handsThen?.who ?? null
      if (who == null) {
        let most = SMILE_UP
        for (const id of guests) {
          const v: number[] = []
          for (let i = a; i <= b; i++) if (t(i) >= from && t(i) <= to) { const s = sight(id, i); if (s?.k === 'f' && s.sm != null) v.push(s.sm) }
          const lift = median(v) - usualSmile.get(id)!
          if (v.length && lift > most) { most = lift; who = id }
        }
      }
      moments.push({ atMs: from, endMs: to, who: who ?? guests[0], reason: 'crowd' })
      k = e
    }

    // 3. The speaker turned to a guest for a while, talking: talking about them
    let lastTurn = -Infinity
    for (const host of hosts) {
      // WEBSITE CHANGE (owner, 31 Dec 2026; sent to Raj for mobileR): two people sitting face to face have the head turned
      // to each other all shot: that is how they sit, not a turn. A turn is measured from the speaker's usual angle in the
      // shot when that is itself turned (a speaker who usually faces the camera keeps the rule exactly as it was)
      const yaws: number[] = []
      for (let i = a; i <= b; i++) { const s = sight(host, i); if (s?.k === 'f' && s.yw != null) yaws.push(s.yw) }
      const usual = median(yaws), base = Math.abs(usual) >= TURN_DEG ? usual : 0
      let start = -1, towards: number | null = null
      for (let i = a; i <= b + 1; i++) {
        let to: number | null = null
        if (i <= b && alone[i] === host && people.talking.who[i] === host) {
          const s = sight(host, i)
          if (s?.k === 'f' && s.yw != null && Math.abs(s.yw) >= TURN_DEG && Math.abs(s.yw - base) >= TURN_DEG && Math.sign(s.yw - base) === Math.sign(s.yw)) {
            // the nearest guest on the side they face
            let near = Infinity
            for (const id of guests) {
              const g = face(id, i)
              if (!g || id === host) continue
              const dx = g.x + g.w / 2 - (s.x + s.w / 2)
              if (Math.sign(dx) === Math.sign(s.yw) && Math.abs(dx) < near) { near = Math.abs(dx); to = id }
            }
          }
        }
        if (to != null && to === towards) continue
        if (towards != null && start >= 0 && t(i - 1) - t(start) >= TURN_MS && t(start) - lastTurn >= TURN_EVERY_MS) {
          moments.push({ atMs: t(start) + 500, endMs: t(i - 1), who: towards, reason: 'turn' })
          lastTurn = t(start)
        }
        start = to != null ? i : -1
        towards = to
      }
    }
  }

  // Placing them: the surest first, each where the plan shows someone else alone, the guest's face is seen and the
  // speaker has had the screen a while
  const skip = opts.skipCutaways ?? []
  const placed: { from: number; to: number; tap: ManualCutaway }[] = []
  for (const m of moments.sort((x, y) => PRIORITY[y.reason] - PRIORITY[x.reason] || x.atMs - y.atMs)) {
    const lead = m.reason === 'hands' || m.reason === 'raised' ? 150 : m.reason === 'crowd' ? 300 : 0
    let at = m.atMs + lead
    let i = cast.frames.findIndex((f) => f.t >= at)
    if (i < 0) continue
    // not straight after a camera cut: a little later, while it still goes on
    const cutAt = people.shotStart[people.shotOf[i]]
    if (at - cutAt < AFTER_CUT_MS) {
      at = cutAt + AFTER_CUT_MS
      if (at > Math.max(m.endMs, m.atMs + lead)) continue
      i = cast.frames.findIndex((f) => f.t >= at)
      if (i < 0) continue
    }
    const [, b] = people.shots[people.shotOf[i]]
    if (t(b) - t(i) < LEFT_MS) continue
    // the guest's face, seen, while the plan shows someone else alone (looked for over the next half second)
    let seen: FBox | null = null
    for (let j = i; j <= b && t(j) - at < 500; j++) {
      const f = face(m.who, j)
      if (f && alone[j] != null && alone[j] !== m.who && !onScreen(j, f)) { seen = f; i = j; break }
    }
    if (!seen) continue
    const len = m.reason === 'hands' || m.reason === 'raised' ? Math.min(MAX_MS, Math.max(MIN_MS, m.endMs - t(i) + 300)) : AUTO_MS
    const from = t(i), to = from + len
    if (placed.some((p) => from < p.to + Math.max(GAP_MS[m.reason], GAP_MS[p.tap.auto!]) && p.from < to + Math.max(GAP_MS[m.reason], GAP_MS[p.tap.auto!]))) continue
    if (manual.some((c) => Math.abs(c.atMs - from) < NEAR_MANUAL_MS)) continue
    if (skip.some((ms) => Math.abs(ms - from) < 750)) continue
    placed.push({ from, to, tap: { atMs: Math.round(from), p: m.who, x: seen.x + seen.w / 2, y: seen.y + seen.h / 2, ms: len, auto: m.reason } })
  }
  return placed.sort((x, y) => x.from - y.from).map((p) => p.tap)
}
