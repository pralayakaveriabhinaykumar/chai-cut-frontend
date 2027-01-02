import { readPeople, shotStarts, shotsOf } from '@/server/subedit/presence'
import { shotKey } from '@/server/subedit/shots'
import type { Cast, FBox, SubEditOptions } from '@/server/subedit/types'
import { wholeOf } from '@/server/subedit/whole'
import { wordsOf } from './graphics'

// ── A title is shown whole, in every style ──
// Khusheel, 2 Jan 2027: "whenever titles are there the frame must expand into wide". The planner does it in Film style
// only, and threw out a film's tilted title card ("BIGGEST FUN RIDE", a box 0.20 of the picture tall) as too tall for a
// line of text. Always on, unlike the fixes of SUBEDIT_FIXES. What a shot needs to be a title is still the planner's own
// rule (whole.ts): words wider than the crop, in most of its readings, nobody large in it.

/** Surely read: a film's name fills the picture, and is no texture */
const SURE = 0.9, TALL = 0.2

/** A reading where surely read words are never too tall for a line: a tilted line's box is taller than the line */
function level(cast: Cast): Cast {
  return { ...cast, frames: cast.frames.map(f => !f.tx ? f : { ...f, tx: f.tx.map(([x, y, w, h, sure], k) => {
    const n = (f.ts?.[k]?.trim().match(/[\p{L}\p{N} ]/gu) ?? []).length
    const t = h > TALL && n >= 3 && sure >= SURE ? TALL : h
    return [x, y + (h - t) / 2, w, t, sure]
  }) }) }
}

/** Words along the bottom are what is being said, or who says it; a name in a top corner, or one there all clip long, is the channel's */
const LOW = 0.75, TOP = 0.15, SIDE = 0.2, ALWAYS = 0.8
/** Under the middle, this many different lines at one height are subtitles placed higher; a line this close over a bottom one is its first half */
const UNDER = 0.55, LINES = 4, NEXT = 1.8
/** The words that may be a title. (wordsOf alone knows subtitles and logos only once they are in three shots) */
function titlesOf(cast: Cast, shotOf: number[]): Map<number, FBox[]> {
  const flat = level(cast), words = wordsOf(flat, shotOf), seen = new Map<string, number[]>(), rows = new Map<number, string[]>()
  const mid = (b: FBox) => b.y + b.h / 2, row = (b: FBox) => Math.round(mid(b) * 15), key = (b: FBox) => `${Math.round((b.x + b.w / 2) * 30)},${Math.round(mid(b) * 30)}`
  for (const [i, lines] of words) {
    const f = flat.frames[i], said = new Map<number, string>()
    for (const b of lines) {
      const k = key(b), at = seen.get(k) ?? []
      if (at.at(-1) !== i) at.push(i)
      seen.set(k, at)
      const nth = f.tx!.findIndex(t => t[0] === b.x && t[1] === b.y && t[2] === b.w)
      said.set(row(b), (said.get(row(b)) ?? '') + (f.ts?.[nth] ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, ''))
    }
    // (what is said on a row, as new lines: a title that moves, is typed on, or is read in pieces stays one)
    for (const [r, line] of said) {
      const all = rows.get(r) ?? []
      if (!all.some(l => l.includes(line) || line.includes(l))) rows.set(r, [...all, line])
    }
  }
  // (there all clip long, and never gone for half of it: an opening and a closing card are two)
  const n = cast.frames.length, always = new Set([...seen].filter(([, at]) => at.at(-1)! - at[0] >= n * ALWAYS && at.every((v, k) => !k || v - at[k - 1] < n / 2)).map(([k]) => k))
  return new Map([...words].map(([i, lines]) => [i, lines.filter(b => {
    const x = b.x + b.w / 2, y = mid(b)
    if (y > UNDER && ((rows.get(row(b))?.length ?? 0) >= LINES || lines.some(l => mid(l) > LOW && mid(l) - y < NEXT * Math.max(l.h, b.h)))) return false
    return y <= LOW && !(y < TOP && Math.abs(x - 0.5) > SIDE) && !always.has(key(b))
  })]))
}

/** The shots (by their keys) that show a title wider than a vertical crop */
export function titleShots(cast: Cast, opts: SubEditOptions, canvasAR: number): string[] {
  if (canvasAR > 1 || !cast.frames.some(f => f.tx?.length)) return []
  const { shotOf, shots } = shotsOf(cast), starts = shotStarts(cast, shots)
  const people = readPeople(cast, opts), text = titlesOf(cast, shotOf)
  // (of the whole frame, black bars and all, as the words' places are)
  const cropW = Math.min(1, canvasAR / (cast.width / Math.max(1, cast.height)))
  return shots.flatMap(([a, b], k) => wholeOf(a, b, cast, people, text, cropW)?.why === 'title' ? [shotKey(starts[k])] : [])
}
