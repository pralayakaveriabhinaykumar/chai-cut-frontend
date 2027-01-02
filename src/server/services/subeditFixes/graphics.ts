import { shotsOf, shotStarts } from '@/server/subedit/presence'
import { shotKey } from '@/server/subedit/shots'
import type { Cast, FBox, PlanSection } from '@/server/subedit/types'
import { PERSON_H, wordy } from '@/server/subedit/whole'

// ── Screens, slides and pictures shown in a conversation ──
// A shot with nobody to follow gets a vertical crop through its middle: fine for scenery, but it cuts the words of a
// phone's screen, a slide or a title. The planner shows such shots whole only in films (whole.ts). Here, after a first
// plan, any such shot whose crop cuts through its words is asked for whole. (Tried and left out, 30 Dec 2026: shots of a
// group of strangers shown whole. It mended a photo grid and spoiled a good close-up in an audience.)

/** A flash of text or a glimpse isn't worth a change of view (whole.ts WHOLE_MIN_MS) */
const LEAST_MS = 700
/** A line is cut when at least this share of it is inside the crop and this share outside */
const CUT_SHARE = 0.1
/** One cut line this tall (share of the picture) is enough; smaller print needs LINES of them in a reading */
const BIG_H = 0.05, LINES = 2
/** …in at least this share of the shot's readings of text */
const READS = 1 / 3
/** Shorter than this is fine print; taller isn't a line of text (whole.ts) */
const MIN_H = 0.02, MAX_H = 0.25
/** Words in the same place in this many shots are a channel's logo; words along the bottom in this many are subtitles */
const LOGO_SHOTS = 3, SUBTITLE_SHOTS = 3, LOW = 0.75

/**
 * The words of each reading that belong to its shot. (whole.ts textOf counts readings, for films: in a conversation text
 * is read only in the few shots without a face, where a slide that stays up would count as a logo.)
 */
export function wordsOf(cast: Cast, shotOf: number[]): Map<number, FBox[]> {
  const read = new Map<number, FBox[]>(), at = new Map<string, Set<number>>(), low = new Set<number>()
  const key = (b: FBox) => `${Math.round((b.x + b.w / 2) * 30)},${Math.round((b.y + b.h / 2) * 30)}`
  cast.frames.forEach((f, i) => {
    if (!f.tx || f.s.some(g => g.h >= PERSON_H)) return
    const lines = f.tx.map(([x, y, w, h], k) => ({ x, y, w, h, str: f.ts?.[k] })).filter(b => b.h >= MIN_H && b.h <= MAX_H && wordy(b.str)).map(({ x, y, w, h }) => ({ x, y, w, h }))
    read.set(i, lines)
    for (const b of lines) {
      (at.get(key(b)) ?? at.set(key(b), new Set()).get(key(b))!).add(shotOf[i])
      if (b.y + b.h / 2 > LOW) low.add(shotOf[i])
    }
  })
  for (const [i, lines] of read) read.set(i, lines.filter(b => at.get(key(b))!.size < LOGO_SHOTS && !(low.size >= SUBTITLE_SHOTS && b.y + b.h / 2 > LOW)))
  return read
}

/** The words the crop cuts in one reading: enough of them to matter */
function cuts(lines: FBox[], crop: FBox): boolean {
  const cut = lines.filter(l => {
    const inside = Math.min(l.x + l.w, crop.x + crop.w) - Math.max(l.x, crop.x)
    return inside > l.w * CUT_SHARE && inside < l.w * (1 - CUT_SHARE)
  })
  return cut.length >= LINES || cut.some(l => l.h >= BIG_H)
}

/** The shots (by their keys) the plan crops but should show whole */
export function shotsToShowWhole(cast: Cast, sections: PlanSection[]): string[] {
  const { shotOf, shots } = shotsOf(cast)
  const starts = shotStarts(cast, shots)
  const text = wordsOf(cast, shotOf)
  const out = new Set<string>()
  for (const s of sections) {
    if (s.layout !== 'vertical' || s.people.length || s.chosen || s.cutaway || s.endMs - s.startMs < LEAST_MS || !s.slots[0]?.path.length) continue
    const at = (i: number) => s.slots[0].path[Math.min(s.slots[0].path.length - 1, i - s.from)]
    let reads = 0, cut = 0
    for (let i = s.from; i <= s.to; i++) { const l = text.get(i); if (l) { reads++; if (cuts(l, at(i))) cut++ } }
    if (cut && cut >= reads * READS) out.add(shotKey(starts[shotOf[s.from]]))
  }
  return [...out]
}
