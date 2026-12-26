// Copy of mobileR src/editor/subedit/whole.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import type { People } from './presence'
import type { Cast, FBox } from './types'

/**
 * Film style: when a shot is better shown as the whole picture (letterboxed, the same view as the "Whole
 * picture" chip) than as one vertical crop. Decided once per camera shot, so it never alternates inside a shot.
 *
 *   title    a line of text (a title card, a credit, a logo row) wider than one vertical crop can hold, in most
 *            of the shot's text readings: a crop would cut words. (Text that stays put through the whole clip —
 *            a channel's watermark — is left out, and so is fine print seen once.) With someone in the shot, only
 *            big text (a title over the picture), not a sign or a page behind them.
 *   spread   three or more people in the shot (present, by the presence rules), nobody talking, farther apart than
 *            one vertical crop can hold, in most of the shot (a group, a dance line): one crop would cut people out.
 *            Two people keep the film rule, one crop on the main one (the user's own picks: never between two,
 *            always the central, biggest or camera-facing one), and a talker keeps their crop. OFF (SPREAD_ON).
 */
export type WholeWhy = 'title' | 'spread'

/** Shorter than this a shot keeps its crop (a flash of text or a glimpse of two people isn't worth a change of view) */
export const WHOLE_MIN_MS = 700
/** The spread must be more than the crop's width by this share (the editor's rule D1: crop + 10 %) */
const SPREAD_OVER = 1.1
/** At least this many people for a spread (two: the main one gets the crop) */
export const SPREAD_PEOPLE = 3
/** Spread is off: in the user's picks a crowd or dance line keeps the crop on the lead (5 of 5 such picks), and the
 * trailer's spread shots have nobody the reader sees. Kept, tested, for the day the reader sees bodies from behind */
export const SPREAD_ON = false
/** …in at least this share of the shot's frames */
const SPREAD_SHARE = 0.6
/** Text: wider than the crop in at least this share of the shot's text readings */
const TEXT_SHARE = 0.5
/** …and in at least this many readings, unless the text is big (one reading of a flash of fine print is not a title) */
const TEXT_READS = 2
/** Text lines shorter than this (share of the frame's height) are fine print, not a title */
const TEXT_MIN_H = 0.02
/** Taller than this it isn't a line of text (the text reader sees letters in rock, fire, carvings) */
const TEXT_MAX_H = 0.2
/** Big text, a title's (share of the frame's height). With someone in the shot only big text counts (a title over
 * the picture, not a sign behind them); big text counts from one reading */
const TEXT_BIG_H = 0.05
/** A text box seen in this share of all the clip's readings at the same place is a watermark */
const WATERMARK_SHARE = 0.25

/** A person this big (a sighting's height, share of the frame's height) in a frame: the reader doesn't read its text,
 * and a shot with such a person in it isn't a title (a talking head's subtitles, a T-shirt, a desk sign, a news caption) */
export const PERSON_H = 0.06
/** …in at least this share of the shot's frames */
const PERSON_SHARE = 0.25
/** Subtitles: lines in the bottom band (centre below this) in at least SUB_SHARE of the clip's readings */
const SUB_Y = 0.75
const SUB_SHARE = 0.1


/** A line's string looks like words (letters or digits), not a texture read as text (railings "l.l.I,l", tiles
 * "1111111", a carved eave "YY.Y*P777?Fff") */
export function wordy(str: string | undefined): boolean {
  if (str == null) return true // readings without strings: trust the boxes
  const t = str.replace(/\s+/g, '')
  const al = [...t].filter((ch) => /[\p{L}\p{N}]/u.test(ch))
  if (al.length < MIN_CHARS || al.length < t.length * 0.7) return false
  // Mostly one-stroke letters (I l 1 | i j t f r): a pattern
  if (al.filter((ch) => /[Il1|ijtfrJ]/.test(ch)).length > al.length * 0.5) return false
  // The same character four times running, or few different ones
  if (/(.)\1\1\1/iu.test(t)) return false
  if (al.length >= 6 && new Set(al.map((ch) => ch.toLowerCase())).size < al.length * 0.3) return false
  // Latin words have vowels
  const latin = al.filter((ch) => /[A-Za-z]/.test(ch))
  if (latin.length >= 4 && latin.filter((ch) => /[aeiouAEIOU]/.test(ch)).length < latin.length * 0.15) return false
  return true
}
const MIN_CHARS = 3

/**
 * Text readings of the clip (frames that were read: tx present, possibly empty) that may be a title: watermarks, fine
 * print, textures, text outside the picture and burned-in subtitles left out; frames with a big person aren't read.
 */
export function textOf(cast: Cast): Map<number, FBox[]> {
  const read: [number, FBox[]][] = []
  cast.frames.forEach((f, i) => {
    if (!f.tx || f.s.some((q) => q.h >= PERSON_H)) return
    const boxes = f.tx
      .map(([x, y, w, h], k) => ({ x, y, w, h, str: f.ts?.[k] }))
      // inside the picture (not an advert band or the letterbox): mostly within it
      .filter((b) => b.x >= -0.02 && b.x + b.w <= 1.02 && b.y >= -0.02 && b.y + b.h <= 1.02)
      .filter((b) => b.h >= TEXT_MIN_H && b.h <= TEXT_MAX_H && wordy(b.str))
    read.push([i, boxes])
  })
  const out = new Map<number, FBox[]>()
  if (!read.length) return out
  // A box's place: its centre and height, coarsely
  const key = (b: FBox) => `${Math.round((b.x + b.w / 2) * 30)},${Math.round((b.y + b.h / 2) * 30)},${Math.round(b.h * 60)}`
  const seen = new Map<string, number>()
  for (const [, bs] of read) for (const k of new Set(bs.map(key))) seen.set(k, (seen.get(k) ?? 0) + 1)
  const mark = new Set([...seen].filter(([, c]) => c >= Math.max(4, read.length * WATERMARK_SHARE)).map(([k]) => k))
  const low = (b: FBox) => b.y + b.h / 2 > SUB_Y
  const subtitled = read.filter(([, bs]) => bs.some((b) => !mark.has(key(b)) && low(b))).length >= Math.max(4, read.length * SUB_SHARE)
  for (const [i, bs] of read) out.set(i, bs.filter((b) => !mark.has(key(b)) && !(subtitled && low(b))).map(({ x, y, w, h }) => ({ x, y, w, h })))
  return out
}

/** A line needs this much room around it (share of the picture's width, both sides together: the editor's rule B1) */
const TEXT_MARGIN = 0.06
/** Words of one line are this close (gap ≤ this many line heights); farther apart (two corner logos) they're apart */
const WORD_GAP = 3

/** The widest line of text: boxes on the same row (overlapping in height) and close together, chained */
function widestRow(bs: FBox[]): { w: number; h: number } {
  let best = 0, tall = 0
  const keep = (w: number, h: number) => { if (w > best) { best = w; tall = h } }
  for (const r of bs) {
    const row = bs.filter((x) => Math.min(x.y + x.h, r.y + r.h) - Math.max(x.y, r.y) > 0.5 * Math.min(x.h, r.h)).sort((p, q) => p.x - q.x)
    let from = row[0].x, to = row[0].x + row[0].w, h = row[0].h
    for (const x of row.slice(1)) {
      if (x.x - to > WORD_GAP * Math.max(x.h, r.h)) { keep(to - from, h); from = x.x; h = 0 }
      to = Math.max(to, x.x + x.w); h = Math.max(h, x.h)
    }
    keep(to - from, h)
  }
  return { w: best, h: tall }
}

/** A whole picture: why, and the frames it covers */
export interface Whole { why: WholeWhy; from: number; to: number }

/** Is a reading's text wider than a crop holds? */
const wideIn = (r: FBox[] | undefined, cropW: number) => !!r && r.length > 0 && widestRow(r).w + TEXT_MARGIN > cropW

/**
 * Why shot [a, b] should be the whole picture, and over which frames, or null. cropW: a full-height vertical crop's
 * width (share of the picture's width).
 */
export function wholeOf(a: number, b: number, cast: Cast, people: People, text: Map<number, FBox[]>, cropW: number, talked = false, least = SPREAD_PEOPLE): Whole | null {
  const len = b - a + 1
  if ((len * 1000) / cast.fps < WHOLE_MIN_MS) return null
  const there = (i: number) => people.ids.filter((id) => people.present.get(id)![i] && people.boxes.get(id)![i])
  // A title is text on its own: no person in the shot, or only a small one
  let big = 0
  for (let i = a; i <= b; i++) if (cast.frames[i].s.some((q) => q.h >= PERSON_H)) big++
  if (big < len * PERSON_SHARE) {
    // With (small) people in most of it only big text counts: a title over the picture, not a sign behind them
    let peopled = 0
    for (let i = a; i <= b; i++) if (there(i).length) peopled++
    const withPeople = peopled >= len * 0.5
    let reads = 0, bigWide = 0, wide = 0
    for (let i = a; i <= b; i++) {
      const all = text.get(i)
      if (!all) continue
      const r = withPeople ? all.filter((x) => x.h >= TEXT_BIG_H) : all
      reads++
      if (!wideIn(r, cropW)) continue
      wide++
      if (widestRow(r).h >= TEXT_BIG_H) bigWide++
    }
    if ((wide >= TEXT_READS || bigWide) && wide >= reads * TEXT_SHARE) return { why: 'title', from: a, to: b }
  }

  // Spread: everyone present, farther apart than a crop holds
  if (talked || !SPREAD_ON) return null
  let spread = 0
  for (let i = a; i <= b; i++) {
    const bs = there(i).map((id) => people.boxes.get(id)![i]!)
    if (bs.length < least) continue
    const span = Math.max(...bs.map((x) => x.x + x.w)) - Math.min(...bs.map((x) => x.x))
    if (span > cropW * SPREAD_OVER) spread++
  }
  if (spread >= len * SPREAD_SHARE) return { why: 'spread', from: a, to: b }
  return null
}

/** Two shots show the same text (a credit card split by a false cut): their wide lines overlap */
export function sameText(a: number, b: number, c: number, d: number, text: Map<number, FBox[]>, cropW: number): boolean {
  const lines = (p: number, q: number) => { const out: FBox[] = []; for (let i = p; i <= q; i++) { const r = text.get(i); if (r && wideIn(r, cropW)) out.push(...r) } return out }
  const u = (bs: FBox[]) => ({ x: Math.min(...bs.map((x) => x.x)), y: Math.min(...bs.map((x) => x.y)), r: Math.max(...bs.map((x) => x.x + x.w)), b: Math.max(...bs.map((x) => x.y + x.h)) })
  const p = lines(a, b), q = lines(c, d)
  if (!p.length || !q.length) return false
  const P = u(p), Q = u(q)
  const iw = Math.min(P.r, Q.r) - Math.max(P.x, Q.x), ih = Math.min(P.b, Q.b) - Math.max(P.y, Q.y)
  if (iw <= 0 || ih <= 0) return false
  const inter = iw * ih, area = (z: typeof P) => (z.r - z.x) * (z.b - z.y)
  return inter / (area(P) + area(Q) - inter) >= 0.5
}
