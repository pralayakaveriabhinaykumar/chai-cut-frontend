// Copy of mobileR src/editor/subedit/shots.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import { shotsOf, shotStarts } from './presence'
import type { Cast, ManualCutaway, SubEditOptions } from './types'

/**
 * Shots chosen by hand: in a shot Sub-edit got wrong, the person picks who it follows (or the whole
 * picture) with one tap, and only that shot changes. A shot is known by where it starts in the video.
 */

/** The key a shot's choice is kept under (SubEditOptions.shots): its start, source ms */
export const shotKey = (startMs: number) => String(Math.round(startMs))

export interface ShotHere {
  key: string
  startMs: number
  endMs: number
  /** Everyone seen in it (merged people as one; those left out, and pictures, not), left to right */
  people: number[]
}

/** The camera shot at a moment of the video (source ms), and who is seen in it */
export function shotAt(cast: Cast, srcMs: number, opts: SubEditOptions): ShotHere | null {
  if (!cast.frames.length) return null
  const { shots } = shotsOf(cast)
  const starts = shotStarts(cast, shots)
  let k = 0
  while (k + 1 < shots.length && starts[k + 1] <= srcMs) k++
  const [a, b] = shots[k]
  const into = new Map(opts.merge)
  const resolve = (p: number) => { let q = p; for (let n = 0; n < 8 && into.has(q); n++) q = into.get(q)!; return q }
  const gone = new Set([...opts.exclude, ...cast.people.filter((p) => !p.alive && !(opts.include ?? []).includes(p.id)).map((p) => p.id)])
  const seen = new Map<number, { n: number; x: number }>()
  for (let i = a; i <= b; i++) {
    for (const s of cast.frames[i].s) {
      if (s.k === 'g') continue
      const id = resolve(s.p)
      if (gone.has(id)) continue
      const v = seen.get(id) ?? { n: 0, x: 0 }
      v.n++; v.x += s.x + s.w / 2
      seen.set(id, v)
    }
  }
  // Seen on a few readings at least (not a face that flickers past)
  const least = Math.min(3, Math.ceil((b - a + 1) / 4))
  const people = [...seen].filter(([, v]) => v.n >= least).sort((p, q) => p[1].x / p[1].n - q[1].x / q[1].n).map(([id]) => id)
  return { key: shotKey(starts[k]), startMs: starts[k], endMs: k + 1 < shots.length ? starts[k + 1] : cast.endMs, people }
}

/**
 * A tap on someone in a shot, as a cutaway: where their face is at the moment shown (or the nearest moment in that
 * shot they're seen). null: never seen in this shot.
 */
export function tapAt(cast: Cast, here: ShotHere, person: number, srcMs: number, opts: SubEditOptions): ManualCutaway | null {
  const into = new Map(opts.merge)
  const resolve = (p: number) => { let q = p; for (let n = 0; n < 8 && into.has(q); n++) q = into.get(q)!; return q }
  let best: { t: number; x: number; y: number; p: number } | null = null
  for (const f of cast.frames) {
    if (f.t < here.startMs || f.t >= here.endMs) continue
    if (best && Math.abs(f.t - srcMs) >= Math.abs(best.t - srcMs)) continue
    // a face that was really seen, not a body or a guess between readings
    const s = f.s.find((q) => q.k === 'f' && resolve(q.p) === person)
    if (s) best = { t: f.t, x: s.x + s.w / 2, y: s.y + s.h / 2, p: s.p }
  }
  // the cutaway starts at the moment shown, kept inside the shot
  return best ? { atMs: Math.max(here.startMs, Math.min(here.endMs - 1, Math.round(srcMs))), p: best.p, x: r4(best.x), y: r4(best.y) } : null
}

const r4 = (v: number) => Math.round(v * 10000) / 10000
