import type { Cast, SubEditOptions } from '@/server/subedit/types'

// ── Things taken for people ──
// The reader sometimes finds a "face" in a hand, a shirt's pattern, a lamp or a plant, and the planner then gives it a
// box of its own (seen on QA, 30 Dec 2026: a split screen with the speaker's hand in the lower half). Two signs tell
// them from people, and a real face has at least one: the eye goes to it (attention), or shoulders are under it.

/** The eye goes to a real face at least this much (the reader's attention map, 0–1) */
const LOOKED_AT = 0.15
/** …and a body is under it in at least this share of the readings of bodies */
const BODY_SHARE = 0.2
/** Judged on at least this many readings of bodies */
const BODY_READS = 2
/** In a crowd nobody is judged: its small, blurred faces look the same to these signs, and leaving some out changes the
 *  shot's layout for the worse. This many faces in a frame, in most of the frames someone is in */
const CROWD = 5
/** A "face" this tall (share of the picture) that the eye ignores is no face, whatever stands near it */
const HUGE_H = 0.3, HUGE_LOOKED_AT = 0.1

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1] }

/** The people of a reading who are not people (by their ids) */
export function notPeople(cast: Cast): number[] {
  const seen = new Map<number, { a: number[]; s: number[]; h: number[]; body: number; reads: number; crowd: number }>()
  for (const f of cast.frames) for (const g of f.s) {
    if (g.k !== 'f') continue
    let r = seen.get(g.p)
    if (!r) seen.set(g.p, r = { a: [], s: [], h: [], body: 0, reads: 0, crowd: 0 })
    r.h.push(g.h)
    if (f.s.length >= CROWD) r.crowd++
    if (g.a != null) r.a.push(g.a)
    if (g.s != null) r.s.push(g.s)
    if (f.hp) {
      r.reads++
      const cx = g.x + g.w / 2, cy = g.y + g.h / 2
      // shoulders: about under the face, a little to several faces wide
      if (f.hp.some(([x, y, w]) => Math.abs(x - cx) < 1.2 * g.w && y - cy > -0.3 * g.h && y - cy < 2.2 * g.h && w > 0.6 * g.w && w < 6 * g.w)) r.body++
    }
  }
  const doubted = new Set([...seen].filter(([, r]) => {
    if (r.crowd * 2 > r.h.length) return false
    if (!r.a.length || (r.s.length && median(r.s) > 0)) return false // not measured, or talking
    const looked = median(r.a)
    if (median(r.h) >= HUGE_H && looked < HUGE_LOOKED_AT) return true
    return looked < LOOKED_AT && r.reads >= BODY_READS && r.body < r.reads * BODY_SHARE
  }).map(([p]) => p))
  // Only beside someone surely real: alone, a doubted face may be the one person there (a streamer in a small corner view)
  return [...doubted].filter(p => {
    let beside = 0
    for (const f of cast.frames) if (f.s.some(g => g.p === p && g.k === 'f') && f.s.some(g => g.k === 'f' && !doubted.has(g.p))) beside++
    return beside * 2 >= seen.get(p)!.h.length
  })
}

/** The choices with those left out, unless the person chose them themselves */
export function withoutNotPeople(cast: Cast, opts: SubEditOptions): SubEditOptions {
  const mine = new Set<number>([...opts.include, ...opts.exclude, ...opts.merge.flat(), ...Object.values(opts.shots ?? {}).filter((v): v is number => v !== 'wide'), ...(opts.cutaways ?? []).map(c => c.p)])
  if (opts.only != null) mine.add(opts.only)
  const out = notPeople(cast).filter(p => !mine.has(p))
  return out.length ? { ...opts, exclude: [...opts.exclude, ...out] } : opts
}
