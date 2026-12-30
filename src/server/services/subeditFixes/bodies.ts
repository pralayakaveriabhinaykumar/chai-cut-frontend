import type { Cast, PlanSection } from '@/server/subedit/types'

// ── Someone seen from behind, or in the dark ──
// A shot where no face is found gets its crop from where the eye goes, which often misses a person whose back is turned
// or whose face is dark. The reader still sees their shoulders: when the crop would cut them, it moves onto them.

/** Shoulders at least this wide (share of the picture), in at least this share of the shot's readings of bodies */
const LEAST_W = 0.1, SHARE = 0.5
/** The body's middle must be inside this middle part of the crop; else the crop moves */
const MIDDLE = 0.6

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1] }

/** The plan with those crops moved */
export function ontoBodies(cast: Cast, sections: PlanSection[]): PlanSection[] {
  return sections.map(s => {
    if (s.layout !== 'vertical' || s.people.length || s.chosen || s.cutaway || s.slots.length !== 1 || !s.slots[0].path.length) return s
    const reads = cast.frames.slice(s.from, s.to + 1).filter(f => f.hp)
    const xs = reads.map(f => f.hp!.filter(b => b[2] >= LEAST_W).sort((a, b) => b[2] - a[2])[0]?.[0]).filter((x): x is number => x != null)
    if (!xs.length || xs.length < reads.length * SHARE) return s
    const x = median(xs), path = s.slots[0].path, mid = path[path.length >> 1]
    if (Math.abs(x - (mid.x + mid.w / 2)) <= (mid.w * MIDDLE) / 2) return s
    return { ...s, slots: [{ ...s.slots[0], path: path.map(b => ({ ...b, x: Math.min(1 - b.w, Math.max(0, x - b.w / 2)) })) }] }
  })
}
