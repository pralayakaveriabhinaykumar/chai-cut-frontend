/**
 * "Use template", Stage 2: the template's texts -> "Your text" overlays on the clip, for the user to fill in.
 * Pure: the same template, pieces and ids give the same texts.
 *
 * - Times: a text moves and stretches with the piece it is in (pieces sit on whole frames and may follow the
 *   music's tempo, so they are not always at their slot's time). A text that starts after the last filled piece
 *   is left out; one that runs past it is cut there, and what is left is dropped when it is a mere flash.
 * - Many short texts one after another in one place (words, phrases the reader did not call captions) are ONE
 *   text over their whole time: a user gets a few texts to fill, never dozens. At most MAX_TEXTS are kept.
 * - Place: as in the reel, moved inside the apps' safe area (top 14 %, bottom 20 %, 60 px sides clear:
 *   reel-skills house rules) and narrowed when wider than it. Two texts that were apart in the reel are not
 *   left on top of each other by that move; texts that were on top of each other in the reel may stay so.
 * - "Your text" always fits on ONE line (QA export, r10: it broke as "Yo / ur / tex"): the box widens round its own
 *   middle, the letters get smaller only when even the safe width is not enough.
 * - busy (the face and the captions on the clip, with times): never on the captions; off the face and off another
 *   text when there is room, at the nearest free place above or below; with no free place an unsure text (score
 *   under 0.5) is left out, a sure one may stay on the face.
 * - Size: the reel's letter height on our 1080-wide frame, kept between MIN_TEXT_PX and MAX_TEXT_PX.
 */
import { PLACEHOLDER, type Box, type ReelTemplate, type TemplateText } from './template'
import type { PlaceTexts } from './types'
import type { TextOverlay } from '../types'

/** shares of the 1080 x 1920 frame that stay clear of the apps' buttons and words */
export const SAFE = { left: 60 / 1080, right: 1 - 60 / 1080, top: 0.14, bottom: 0.8 }
/** font size, px at 1080 wide */
export const MIN_TEXT_PX = 40
export const MAX_TEXT_PX = 160
/** most texts one template gives */
export const MAX_TEXTS = 10
/** a text cut shorter than this at the clip's end is dropped */
export const MIN_TEXT_MS = 300
/** texts in one place with at most this gap between them are one text */
const JOIN_GAP_MS = 700
/** a bold font's letters are at most this wide on average, in em (Montserrat Black about 0.68, Anton about 0.45) */
export const CHAR_EM = 0.72
/** a text whose score is below this is left out when it has no free place */
const SURE = 0.5
/** how far apart the places tried above and below are, a share of the frame's height */
const STEP = 0.005
/** a line's height in em (the editor's TEXT_LINE_EM) */
const LINE_EM = 1.15
const W = 1080, H = 1920

type Out = Omit<TextOverlay, 'clip_id'>
interface Group { start_ms: number; end_ms: number; box: Box; main: TemplateText; last: TemplateText; shown: number; score: number }

/** the same row and nearly the same middle: one place on screen */
function samePlace(a: Box, b: Box): boolean {
  const over = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1])
  const mid = Math.abs(a[0] + a[2] / 2 - (b[0] + b[2] / 2))
  return over >= 0.5 * Math.min(a[3], b[3]) && mid <= 0.12
}
const union = (a: Box, b: Box): Box => {
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1])
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y]
}
const hits = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]

export const placeTexts: PlaceTexts = (t, pieces, newId, busy = []) => {
  if (!pieces.length || !t.texts.length) return []
  const filled = [...pieces].sort((a, b) => a.start_ms - b.start_ms)
  const last = filled[filled.length - 1]
  const lastReelEnd = t.slots[last.slot]?.end_ms ?? 0
  /** a reel time -> the clip's time, through the piece of the slot it falls in */
  const toClip = (r: number): number => {
    for (const p of filled) {
      const s = t.slots[p.slot]
      if (!s) continue
      if (r < s.start_ms) return p.start_ms                               // in a gap before this slot
      if (r < s.end_ms) return p.start_ms + (r - s.start_ms) / (s.end_ms - s.start_ms) * (p.end_ms - p.start_ms)
    }
    return last.end_ms
  }

  // one text for many short ones in one place, one after another
  const groups: Group[] = []
  for (const x of [...t.texts].sort((a, b) => a.start_ms - b.start_ms || a.box[1] - b.box[1])) {
    const g = groups.find(g => x.start_ms >= g.last.start_ms && x.start_ms - g.end_ms <= JOIN_GAP_MS && x.start_ms >= g.end_ms - 100 && samePlace(g.last.box, x.box))
    const shown = x.end_ms - x.start_ms
    if (g) {
      g.end_ms = Math.max(g.end_ms, x.end_ms); g.box = union(g.box, x.box); g.last = x; g.score = Math.max(g.score, x.score)
      if (shown > g.main.end_ms - g.main.start_ms) g.main = x
      g.shown += shown
    } else groups.push({ start_ms: x.start_ms, end_ms: x.end_ms, box: x.box, main: x, last: x, shown, score: x.score })
  }

  const px = (size: number) => {
    const [aw, ah] = t.aspect.split(':').map(Number)
    return Math.round(Math.min(MAX_TEXT_PX, Math.max(MIN_TEXT_PX, size * W * (ah / aw))))   // the reel's height on our width
  }
  const placed = groups
    .filter(g => g.start_ms < lastReelEnd)
    .map(g => {
      const start = Math.round(toClip(g.start_ms)), end = Math.round(Math.min(last.end_ms, toClip(g.end_ms)))
      // "Your text" on ONE line: the box widens round its own middle, and the letters get smaller only past the safe width
      const room = SAFE.right - SAFE.left
      const size = Math.max(MIN_TEXT_PX, Math.min(px(g.main.size), Math.floor(room * W / lineEm())))
      const w = Math.min(room, Math.max(g.box[2], lineEm() * size / W + 0.002))     // (+ a hair for rounding)
      const h = size * LINE_EM / H
      const x = Math.min(SAFE.right - w, Math.max(SAFE.left, g.box[0] + g.box[2] / 2 - w / 2))
      const y = Math.min(SAFE.bottom - h, Math.max(SAFE.top, g.box[1]))
      return { g, start, end, size, box: [x, y, w, h] as Box }
    })
    .filter(p => p.end - p.start >= MIN_TEXT_MS)
  // the ones that matter most when there are too many: the longest shown, then the surest
  const kept = placed.length <= MAX_TEXTS ? placed
    : [...placed].sort((a, b) => (b.end - b.start) - (a.end - a.start) || b.g.score - a.g.score).slice(0, MAX_TEXTS)

  // off the captions (always), off the face and off each other (when there is room): the nearest free place above or
  // below, inside the safe area. The surest texts are placed first. No free place: an unsure text is left out, a sure
  // one may stay on the face (never on the captions).
  const during = (p: { start: number; end: number }, b: { start_ms: number; end_ms: number }) => p.start < b.end_ms && b.start_ms < p.end
  const done: typeof kept = []
  for (const p of [...kept].sort((a, b) => b.g.score - a.g.score || a.start - b.start || a.box[1] - b.box[1])) {
    const caps = busy.filter(b => b.what === 'captions' && during(p, b)).map(b => b.box)
    const faces = busy.filter(b => b.what === 'face' && during(p, b)).map(b => b.box)
    const others = done.filter(o => o.start < p.end && p.start < o.end).map(o => o.box)
    const at = (y: number): Box => [p.box[0], y, p.box[2], p.box[3]]
    const clear = (y: number, boxes: Box[]) => !boxes.some(b => hits(at(y), b))
    const ys: number[] = [p.box[1]]
    for (let d = STEP; d <= 1; d += STEP) ys.push(p.box[1] - d, p.box[1] + d)   // nearest first, above before below
    const inside = ys.filter(y => y >= SAFE.top - 1e-9 && y + p.box[3] <= SAFE.bottom + 1e-9)
    const y = inside.find(y => clear(y, [...caps, ...faces, ...others]))
      ?? (p.g.score >= SURE ? inside.find(y => clear(y, [...caps, ...others])) ?? inside.find(y => clear(y, caps)) : undefined)
    if (y === undefined) continue
    p.box[1] = y
    done.push(p)
  }
  done.sort((a, b) => a.start - b.start || a.box[1] - b.box[1] || a.box[0] - b.box[0])

  return done.map((p): Out => ({
    id: newId(), text: PLACEHOLDER, start_ms: p.start, end_ms: p.end,
    // (rounded inwards, so a text at the edge of the safe area stays inside it)
    x: up4(p.box[0]), y: up4(p.box[1]), w: down4(Math.min(p.box[2], SAFE.right - up4(p.box[0]))),
    font: p.g.main.font, size: p.size, color: p.g.main.color, weight: 700,
    animation: p.g.main.animation as Out['animation'], shadow: 'soft',
  }))
}
/** "Your text"'s width in em, at CHAR_EM a letter */
const lineEm = () => PLACEHOLDER.length * CHAR_EM
const up4 = (v: number) => Math.ceil(v * 1e4 - 1e-9) / 1e4
const down4 = (v: number) => Math.floor(v * 1e4 + 1e-9) / 1e4
