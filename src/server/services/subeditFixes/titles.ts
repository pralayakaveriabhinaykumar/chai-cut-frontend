import { readPeople, shotStarts, shotsOf } from '@/server/subedit/presence'
import { shotKey } from '@/server/subedit/shots'
import type { Cast, SubEditOptions } from '@/server/subedit/types'
import { wholeOf } from '@/server/subedit/whole'
import { wordsOf } from './graphics'

// ── A title is shown whole, in every style ──
// Khusheel, 2 Jan 2027: "whenever titles are there the frame must expand into wide". The planner does it in Film style
// only, and threw out a film's tilted title card ("BIGGEST FUN RIDE", a box 0.20 of the picture tall) as too tall for a
// line of text. Always on, unlike the fixes of SUBEDIT_FIXES. What a shot needs to be a title is still the planner's own
// rule (whole.ts): words wider than the crop, in most of its readings, nobody large in it.

/** The narrowest letters, width over height (condensed capitals) */
const NARROW = 0.35
/** Surely read: a film's name fills the picture, and is no texture */
const SURE = 0.9, TALL = 0.2

/** A reading with each line as tall as its letters can be: the box of a tilted line is taller than the line */
function level(cast: Cast): Cast {
  const shape = cast.width / Math.max(1, cast.height)
  return { ...cast, frames: cast.frames.map(f => !f.tx ? f : { ...f, tx: f.tx.map(([x, y, w, h, sure], k) => {
    const n = (f.ts?.[k]?.trim().match(/[\p{L}\p{N} ]/gu) ?? []).length
    let t = n >= 6 ? Math.min(h, (w * shape) / (n * NARROW)) : h
    if (t > TALL && n >= 3 && sure >= SURE) t = TALL
    return [x, y + (h - t) / 2, w, t, sure]
  }) }) }
}

/** The shots (by their keys) that show a title wider than a vertical crop */
export function titleShots(cast: Cast, opts: SubEditOptions, canvasAR: number): string[] {
  if (canvasAR > 1 || !cast.frames.some(f => f.tx?.length)) return []
  const { shotOf, shots } = shotsOf(cast), starts = shotStarts(cast, shots)
  const people = readPeople(cast, opts), text = wordsOf(level(cast), shotOf)
  const cropW = Math.min(1, canvasAR / (cast.width / Math.max(1, cast.height / (cast.picture?.[3] ?? 1))))
  return shots.flatMap(([a, b], k) => wholeOf(a, b, cast, people, text, cropW)?.why === 'title' ? [shotKey(starts[k])] : [])
}
