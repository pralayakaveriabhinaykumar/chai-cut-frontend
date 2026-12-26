// Copy of mobileR src/editor/subedit/wide.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import type { People } from './presence'
import type { Cast, FBox, PlanSection } from './types'

/**
 * Zoomed-out shots with nobody to follow: the whole stage or hall, every face small and nobody talking in the picture.
 * Following one small face there puts the frame wherever that face happens to be, often in a corner on a logo or
 * an empty edge. Instead the crop goes where the eye goes in the whole picture (Vision's attention map, read by the
 * scene reader): the stage's middle, the group, the action. It keeps its size and holds still for the section.
 * Needs the reading's attention (Frame.ac); without it nothing changes.
 */

/** Faces this small (share of the picture's height) or smaller: a zoomed-out shot */
const SMALL = 0.07
/** The crop must move at least this much (share of its width) to be worth changing */
const MOVE = 0.15

export function framedWide(sections: PlanSection[], cast: Cast, people: People): PlanSection[] {
  if (!cast.frames.some((f) => f.ac)) return sections
  const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]
  return sections.map((s) => {
    if (s.layout !== 'vertical' || s.slots.length !== 1 || s.chosen || s.cutaway || s.talker != null || s.whole) return s
    const slot = s.slots[0]
    // every face here is small
    const hs: number[] = []
    for (let i = s.from; i <= s.to; i++) for (const q of cast.frames[i].s) if (q.k === 'f') hs.push(q.h)
    if (hs.length && Math.max(...hs) > SMALL * 1.5) return s
    if (hs.length && median(hs) > SMALL) return s
    if (slot.person != null) {
      const own: number[] = []
      for (let i = s.from; i <= s.to; i++) { const b = people.boxes.get(slot.person)?.[i]; if (b) own.push(b.h) }
      if (own.length && median(own) > SMALL) return s
    }
    const xs: number[] = [], ys: number[] = []
    for (let i = s.from; i <= s.to; i++) { const a = cast.frames[i].ac; if (a) { xs.push(a[0]); ys.push(a[1]) } }
    if (!xs.length) return s
    const w = median(slot.path.map((b) => b.w)), h = median(slot.path.map((b) => b.h))
    const y = median(slot.path.map((b) => b.y))
    const x = Math.min(1 - w, Math.max(0, median(xs) - w / 2))
    const was = median(slot.path.map((b) => b.x))
    if (Math.abs(x - was) < MOVE * w) return s
    const box: FBox = { x, y: Math.min(1 - h, Math.max(0, y)), w, h }
    return { ...s, people: [], slots: [{ ...slot, person: null, path: slot.path.map(() => ({ ...box })) }] }
  })
}
