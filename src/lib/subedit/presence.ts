// Copy of mobileR src/editor/subedit/presence.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import { whoTalks, type Talking } from './speaker'
import type { Cast, CastSighting, FBox, SubEditOptions } from './types'

/**
 * Who is really in the shot, frame by frame, without flicker. The whole clip is known before any
 * decision, so this looks both ways in time: a face missed for a moment, a blink of a passer-by or
 * a detection that comes and goes never changes who is in the shot.
 */

/** A person counts as in the shot when their face is at least this share of the biggest one there */
export const IN_SHOT_SHARE = 0.4
/**
 * …and not clearly out of focus next to the sharpest face (film keeps the background soft): their
 * edge detail at least this share of the sharpest's (it's a variance: 0.2 ≈ half as crisp)
 */
export const IN_FOCUS_SHARE = 0.2
/** …and not where the eye doesn't go: attention at least this share of the most-looked-at face (when smaller) */
export const ATTENTION_SHARE = 0.15
/** …judged on at least this many readings (one frame's sharpness can be glitter on a costume) */
const FOCUS_READINGS = 3
/** …as they are over this long either side */
const AROUND_MS = 4000
/** Shorter than this, someone's appearing or disappearing isn't real (a missed face, a passer-by) */
export const MIN_RUN_MS = 1000

export interface People {
  ids: number[]
  /** Per person: their box at each frame (null when they're nowhere to be seen) */
  boxes: Map<number, (FBox | null)[]>
  /** Per person: the sighting kind at each frame */
  kinds: Map<number, (CastSighting['k'] | null)[]>
  /** Per person: in the shot at each frame (smoothed) */
  present: Map<number, boolean[]>
  /** Who's talking, moment by moment */
  talking: Talking
  /** The people the clip is about: they speak, come back, or stay (not a face in a cutaway) */
  main: Set<number>
  /** Per person: how much they're the one to look at, frame by frame (size, focus, attention, middle) */
  weight: Map<number, number[]>
  /** The camera shot each frame is in, and the shots as [from, to] frame ranges (inclusive) */
  shotOf: number[]
  shots: [number, number][]
  /** Where each shot really starts (its cut, to the frame; the clip's start for the first) */
  shotStart: number[]
}

/** Shots: frames between camera cuts */
export function shotsOf(cast: Cast): { shotOf: number[]; shots: [number, number][] } {
  const shotOf: number[] = []
  const shots: [number, number][] = []
  let shot = 0, start = 0
  const cuts = [...cast.cuts].sort((a, b) => a - b)
  let c = 0
  cast.frames.forEach((f, i) => {
    let cutHere = false
    while (c < cuts.length && cuts[c] <= f.t + 0.5) { cutHere = true; c++ }
    if (cutHere && i > 0) { shots.push([start, i - 1]); shot++; start = i }
    shotOf.push(shot)
  })
  if (cast.frames.length) shots.push([start, cast.frames.length - 1])
  return { shotOf, shots }
}

/** Where each shot starts: at its cut, to the frame (the grid frame after it can be up to a grid step later) */
export function shotStarts(cast: Cast, shots: [number, number][]): number[] {
  const cuts = [...cast.cuts].sort((a, b) => a - b)
  return shots.map(([a], k) => {
    if (k === 0) return cast.frames[a]?.t ?? cast.startMs
    const prev = cast.frames[a - 1]?.t ?? -Infinity, here = cast.frames[a].t
    return cuts.find((c) => c > prev && c <= here + 0.5) ?? here
  })
}

export function readPeople(cast: Cast, opts: SubEditOptions): People {
  const n = cast.frames.length
  const { shotOf, shots } = shotsOf(cast)
  // Merged people become one; left-out people and pictures are dropped
  const into = new Map<number, number>()
  for (const [from, to] of opts.merge) into.set(from, to)
  const resolve = (p: number) => { let q = p; for (let k = 0; k < 8 && into.has(q); k++) q = into.get(q)!; return q }
  const dead = new Set(cast.people.filter((p) => !p.alive && !(opts.include ?? []).includes(p.id)).map((p) => p.id))
  const out = new Set(opts.exclude)
  const ids = [...new Set(cast.people.map((p) => resolve(p.id)))].filter((id) => !out.has(id) && !dead.has(id))

  const boxes = new Map<number, (FBox | null)[]>(ids.map((id) => [id, new Array(n).fill(null)]))
  const kinds = new Map<number, (CastSighting['k'] | null)[]>(ids.map((id) => [id, new Array(n).fill(null)]))
  const mouths = new Map<number, (number | null)[]>(ids.map((id) => [id, new Array(n).fill(null)]))
  const moving = new Map<number, (number | null)[]>(ids.map((id) => [id, new Array(n).fill(null)]))
  const sharp = new Map<number, (number | null)[]>(ids.map((id) => [id, new Array(n).fill(null)]))
  const look = new Map<number, (number | null)[]>(ids.map((id) => [id, new Array(n).fill(null)]))
  const rank = { f: 0, b: 1, g: 2 } as const
  cast.frames.forEach((f, i) => {
    for (const s of f.s) {
      const id = resolve(s.p)
      const kb = kinds.get(id)
      if (!kb) continue
      if (kb[i] && rank[kb[i]!] <= rank[s.k]) continue
      boxes.get(id)![i] = { x: s.x, y: s.y, w: s.w, h: s.h }
      kb[i] = s.k
      mouths.get(id)![i] = s.m ?? null
      moving.get(id)![i] = s.k === 'f' ? s.v ?? null : null
      sharp.get(id)![i] = s.k === 'f' ? s.q ?? null : null
      look.get(id)![i] = s.k === 'f' ? s.a ?? null : null
    }
  })

  // Attention is read every few frames: each face keeps its last reading for half a second
  const holdLook = Math.max(1, Math.round(cast.fps * 0.5))
  for (const id of ids) {
    const a = look.get(id)!
    let last: number | null = null, age = 0
    for (let i = 0; i < n; i++) { if (a[i] != null) { last = a[i]; age = 0 } else if (last != null && ++age <= holdLook && kinds.get(id)![i] === 'f') a[i] = last }
  }

  // In the shot (raw): seen, not tiny next to the biggest face, not out of focus next to the sharpest,
  // and not somewhere the eye doesn't go (background people, extras, a blurred shoulder in front).
  // Judged over the seconds around (AROUND_MS either way in the same shot): focus and attention wobble
  // from frame to frame, and someone sitting there all along must not come and go with them.
  const raw = new Map<number, boolean[]>(ids.map((id) => [id, new Array(n).fill(false)]))
  const weight = new Map<number, number[]>(ids.map((id) => [id, new Array(n).fill(0)]))
  const share = new Map(ids.map((id) => [id, { size: new Array<number | null>(n).fill(null), focus: new Array<number | null>(n).fill(null), eye: new Array<number | null>(n).fill(null) }]))
  for (let i = 0; i < n; i++) {
    const big = Math.max(0, ...ids.map((id) => boxes.get(id)![i]?.h ?? 0))
    const crisp = Math.max(0, ...ids.map((id) => sharp.get(id)![i] ?? 0))
    const seen = Math.max(0, ...ids.map((id) => look.get(id)![i] ?? 0))
    const faces = ids.filter((id) => kinds.get(id)![i] === 'f').length
    for (const id of ids) {
      const b = boxes.get(id)![i]
      if (!b) continue
      const size = b.h / Math.max(1e-6, big)
      const q = sharp.get(id)![i], a = look.get(id)![i]
      const sh = share.get(id)!
      sh.size[i] = size
      sh.focus[i] = faces >= 2 && q != null && crisp > 0 ? q / crisp : null
      sh.eye[i] = faces >= 2 && a != null && seen > 0 ? a / seen : null
      const focus = q != null && crisp > 0 ? Math.sqrt(q / crisp) : 0.7
      const eye = a != null && seen > 0 ? a / seen : 0.5
      const middle = 1 - 0.6 * Math.min(1, Math.abs(b.x + b.w / 2 - 0.5) * 2)
      weight.get(id)![i] = size * focus * (0.4 + 0.6 * eye) * middle
    }
  }

  // Someone who speaks in this clip is one of the people it's about: in focus or not, they count
  const talk = whoTalks(cast, opts, ids, resolve, shots, kinds, mouthTalk(cast, ids, kinds, mouths, moving))
  const said = new Map<number, number>()
  talk.who.forEach((id, i) => { if (id != null && talk.evidence.get(id)![i] > 1) said.set(id, (said.get(id) ?? 0) + 1) })
  const around = Math.round((AROUND_MS / 1000) * cast.fps)
  for (const id of ids) {
    const sh = share.get(id)!
    const speaks = (said.get(id) ?? 0) >= cast.fps * 2
    for (const [a, b] of shots) {
      for (let i = a; i <= b; i++) {
        if (!boxes.get(id)![i]) continue
        const mid = (v: (number | null)[], least = 1) => { const w: number[] = []; for (let k = Math.max(a, i - around); k <= Math.min(b, i + around); k += 2) if (v[k] != null) w.push(v[k]!); return w.length >= least ? median(w) : null }
        // Out of focus only on several readings: one frame's sharpness can be a costume's sequins, not a face
        const size = mid(sh.size) ?? sh.size[i]!, focus = mid(sh.focus, FOCUS_READINGS), eye = mid(sh.eye)
        const b0 = boxes.get(id)![i]!
        // (half out of the picture: a shoulder at its edge, someone leaving)
        const cutOff = !speaks && (b0.x < -0.15 * b0.w || b0.x + b0.w > 1 + 0.15 * b0.w)
        raw.get(id)![i] = !cutOff && size >= IN_SHOT_SHARE && (speaks || (!(focus != null && focus < IN_FOCUS_SHARE) && !(eye != null && eye < ATTENTION_SHARE && size < 0.7)))
      }
      // Sitting there all along (as big at the end as at the start): one answer for the whole shot
      const at: number[] = []
      for (let i = a; i <= b; i++) if (boxes.get(id)![i]) at.push(i)
      const sizes = at.map((i) => sh.size[i]!).sort((x, y) => x - y)
      if (at.length && sizes[Math.floor(at.length * 0.9)] < sizes[Math.floor(at.length * 0.1)] * 1.6) {
        const yes = at.filter((i) => raw.get(id)![i]).length * 2 >= at.length
        for (const i of at) raw.get(id)![i] = yes
      }
    }
  }

  // Whoever has really talked in a shot is in it all through, however small, soft or off to the side they are
  for (const [a, b] of shots) {
    const spoke = new Map<number, number>()
    for (let i = a; i <= b; i++) {
      const id = talk.who[i]
      if (id == null || !boxes.get(id)![i] || talk.evidence.get(id)![i] <= 1) continue
      if (share.get(id)!.size[i]! >= 0.2) spoke.set(id, (spoke.get(id) ?? 0) + 1)
    }
    for (const [id, c] of spoke) if (c >= cast.fps) for (let i = a; i <= b; i++) if (boxes.get(id)![i]) raw.get(id)![i] = true
  }

  // Smoothed, shot by shot: a majority over ±0.4 s, then gaps and blips under a second removed
  const half = Math.max(1, Math.round(0.4 * cast.fps))
  const minRun = Math.max(1, Math.round((MIN_RUN_MS / 1000) * cast.fps))
  const present = new Map<number, boolean[]>()
  for (const id of ids) {
    const r = raw.get(id)!
    const p = new Array<boolean>(n).fill(false)
    for (const [a, b] of shots) {
      for (let i = a; i <= b; i++) {
        let yes = 0, all = 0
        for (let k = Math.max(a, i - half); k <= Math.min(b, i + half); k++) { all++; if (r[k]) yes++ }
        p[i] = yes * 2 > all
      }
      fillShort(p, a, b, minRun, true)   // gaps first: a missed face shouldn't split them in two
      fillShort(p, a, b, minRun, false)  // then blips
    }
    present.set(id, p)
  }

  // Interpolate boxes over short gaps inside a shot, so framing has a box wherever they're present
  for (const id of ids) {
    const bx = boxes.get(id)!
    const pr = present.get(id)!
    for (const [a, b] of shots) fillBoxes(bx, pr, a, b)
  }

  const shotStart = shotStarts(cast, shots)
  const main = new Set(ids.filter((id) => {
    const p = present.get(id)!
    let all = 0, times = 0
    for (const [a, b] of shots) { let c = 0; for (let i = a; i <= b; i++) if (p[i]) c++; all += c; if (c >= cast.fps * 0.8) times++ }
    return (said.get(id) ?? 0) >= cast.fps || times >= 2 || all >= cast.fps * 5
  }))
  return { ids, boxes, kinds, present, main, talking: talk, weight, shotOf, shots, shotStart }
}

/** Runs of `value` shorter than `min` frames inside [a, b] become the other value (whole-shot runs stay) */
function fillShort(p: boolean[], a: number, b: number, min: number, value: boolean) {
  let i = a
  while (i <= b) {
    if (p[i] !== value) { i++; continue }
    let j = i
    while (j + 1 <= b && p[j + 1] === value) j++
    const whole = i === a && j === b
    // A gap (value false) only counts as one between two stretches of being there
    const bounded = !value ? i > a && j < b : true
    if (j - i + 1 < min && !whole && bounded) for (let k = i; k <= j; k++) p[k] = !value
    i = j + 1
  }
}

/** Fills missing boxes where the person is present: between two sightings eased linearly, else held */
function fillBoxes(bx: (FBox | null)[], pr: boolean[], a: number, b: number) {
  let last = -1
  for (let i = a; i <= b; i++) {
    if (bx[i]) {
      if (last >= 0 && i - last > 1) {
        for (let k = last + 1; k < i; k++) {
          const f = (k - last) / (i - last)
          const p = bx[last]!, q = bx[i]!
          bx[k] = { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, w: p.w + (q.w - p.w) * f, h: p.h + (q.h - p.h) * f }
        }
      } else if (last < 0) {
        for (let k = a; k < i; k++) if (pr[k]) bx[k] = { ...bx[i]! }
      }
      last = i
    }
  }
  if (last >= 0) for (let k = last + 1; k <= b; k++) if (pr[k]) bx[k] = { ...bx[last]! }
}

/**
 * Talking from the mouth alone, for readings without talking scores, per person per frame (0–1): their mouth moving while there's voice. Mouth movement is the
 * frame-to-frame change in openness over ±0.25 s, above what detection wobble alone reads (measured on
 * still photos: about 0.02 a frame, 0.08 at times), times the voice's loudness. Absolute, not scaled
 * to the clip, so a clip where nobody talks never has a "talker".
 */
const MOUTH_NOISE = 0.04
const MOUTH_TALK = 0.08
/** Quieter than this the voice counts as silence (for measuring how much mouths wobble when nobody talks) */
const SILENT = 0.12
function mouthTalk(cast: Cast, ids: number[], kinds: Map<number, (CastSighting['k'] | null)[]>, mouths: Map<number, (number | null)[]>, moving: Map<number, (number | null)[]>): Map<number, number[]> {
  const n = cast.frames.length
  const half = Math.max(1, Math.round(0.25 * cast.fps))
  const out = new Map<number, number[]>()
  const moves = new Map<number, number[]>()
  const avg = new Map<number, number[]>()
  const silent: number[] = []
  for (const id of ids) {
    const m = mouths.get(id)!, k = kinds.get(id)!, v = moving.get(id)!
    const move = new Array<number>(n).fill(0)
    // The reader's movement from every reading (dense where it mattered), as change per grid step;
    // else the change between grid frames
    for (let i = 1; i < n; i++) {
      if (v[i] != null) move[i] = v[i]! / cast.fps
      else if (k[i] === 'f' && k[i - 1] === 'f' && m[i] != null && m[i - 1] != null) move[i] = Math.abs(m[i]! - m[i - 1]!)
    }
    const a = move.map((_, i) => {
      let s = 0, c = 0
      for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) { s += move[j]; c++ }
      return s / Math.max(1, c)
    })
    moves.set(id, move); avg.set(id, a)
    for (let i = 0; i < n; i++) if (k[i] === 'f' && (cast.voice[i] ?? 0) < SILENT) silent.push(a[i])
  }
  // How much mouths read as moving while nobody talks: this clip's (and this device's) wobble
  silent.sort((x, y) => x - y)
  const wobble = silent.length >= cast.fps * 2 ? silent[Math.floor(silent.length * 0.9)] : 0
  const noise = Math.max(MOUTH_NOISE, wobble), scale = Math.max(MOUTH_TALK, wobble * 2)
  for (const id of ids) {
    const a = avg.get(id)!
    out.set(id, a.map((v, i) => Math.min(1, Math.max(0, (v - noise) / scale)) * (cast.voice[i] ?? 0)))
  }
  return out
}

/** The median of a list (0 for none) */
export function median(v: number[]): number {
  if (!v.length) return 0
  const s = [...v].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}
