/**
 * "Use template", Stage 2: which part of the user's own video(s) fills each piece of the template's timeline.
 * Pure: the same pieces and videos always give the same moments.
 *
 * - One moment per piece, in order. A piece needs (end_ms - start_ms) x speed of footage.
 * - Never the same footage twice, never across a cut in the user's video, never past a video's end.
 * - Spread: each piece aims at its own share of all the footage (the videos one after the other), so the
 *   clip runs through the videos in their order and uses all of them.
 * - Good parts first: a part judged good (video.good, higher score = better) wins over being in the aimed-at
 *   place, and the first piece gets the best one; a stretch where the face is seen (video.faces) comes next.
 * - What is not known (an empty list) is simply not used: with nothing known the moments are spread evenly.
 * - A piece longer than every clean stretch (a long slot, a video with many cuts) takes the unused stretch with the
 *   fewest cuts inside: never across a cut whenever a clean stretch exists.
 * - Room is kept for the pieces still to come: a start that leaves a long stretch free for a long piece later wins
 *   over the best-placed one that would leave none (r7's long slots on clips cut every 4 s filled 2 of 8 before).
 * - When no footage is left for a piece, it and every piece after it get no moment (the slots drop from the end).
 * Music reels use pickMoments; talking reels (template kind 'talking') use pickTalking: one unbroken stretch of one
 * video (user, 28 Dec: answer A), the reel's cuts become zooms and layout changes on top (apply.ts).
 */
import type { Moment, Piece, PickMoments, SourceVideo } from './types'

/** kept clear of a cut on each side: cut times are known to about a frame */
export const CUT_MARGIN_MS = 50
/** a start inside a word moves to the word's start when it is this close */
const WORD_SNAP_MS = 300
/** how many pieces ahead are looked at, and how many other starts are tried, to keep room for the pieces to come */
const LOOK_AHEAD = 10
const TRIED = 12
/** how much a good part and a seen face count against being far from the aimed-at place (0..1 of all footage) */
const GOOD_WEIGHT = 3
const FACE_WEIGHT = 1

interface Span { a: number; b: number }

/** a video's stretches between its cuts, kept clear of each cut */
function shotsOf(v: SourceVideo): Span[] {
  const cuts = [...new Set(v.cuts.filter(c => c > 0 && c < v.duration_ms))].sort((x, y) => x - y)
  const edges = [0, ...cuts, v.duration_ms]
  const out: Span[] = []
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = edges[i] + (i > 0 ? CUT_MARGIN_MS : 0)
    const b = edges[i + 1] - (i + 1 < edges.length - 1 ? CUT_MARGIN_MS : 0)
    if (b > a) out.push({ a, b })
  }
  return out
}

/** spans minus the used stretches (both sorted) */
function freeOf(shots: Span[], used: Span[]): Span[] {
  const out: Span[] = []
  for (const s of shots) {
    let a = s.a
    for (const u of used) {
      if (u.b <= a || u.a >= s.b) continue
      if (u.a > a) out.push({ a, b: u.a })
      a = Math.max(a, u.b)
    }
    if (s.b > a) out.push({ a, b: s.b })
  }
  return out
}

/** runs of face sightings: sightings closer than the gap belong to one run */
function faceRuns(v: SourceVideo): Span[] {
  const ts = [...new Set(v.faces.map(f => f.t_ms))].sort((x, y) => x - y)
  if (!ts.length) return []
  const steps = ts.slice(1).map((t, i) => t - ts[i]).sort((x, y) => x - y)
  const gap = Math.max(1000, 2 * (steps[steps.length >> 1] ?? 0))
  const runs: Span[] = [{ a: ts[0], b: ts[0] }]
  for (const t of ts.slice(1)) {
    const r = runs[runs.length - 1]
    if (t - r.b <= gap) r.b = t
    else runs.push({ a: t, b: t })
  }
  return runs
}

const overlap = (a: number, b: number, s: Span) => Math.max(0, Math.min(b, s.b) - Math.max(a, s.a))

export const pickMoments: PickMoments = (pieces, videos) => {
  const vids = videos.filter(v => v.duration_ms > 0)
  if (!pieces.length || !vids.length) return []
  const total = vids.reduce((s, v) => s + v.duration_ms, 0)
  const offsets: number[] = []
  vids.reduce((s, v, i) => { offsets[i] = s; return s + v.duration_ms }, 0)
  const best = Math.max(0, ...vids.flatMap(v => v.good.map(g => g.score)))
  const info = vids.map(v => ({
    shots: shotsOf(v),
    cuts: [...new Set(v.cuts.filter(c => c > 0 && c < v.duration_ms))].sort((x, y) => x - y),
    good: best > 0 ? v.good.filter(g => g.end_ms > g.start_ms && g.score > 0).map(g => ({ a: g.start_ms, b: g.end_ms, w: g.score / best })).sort((x, y) => x.a - y.a) : [],
    faces: faceRuns(v),
    goodStarts: [] as number[],
    goodLongest: 0,
    wordStarts: [...new Set(v.words.map(w => w.start_ms))].sort((x, y) => x - y),
    used: [] as Span[],
  }))
  for (const I of info) { I.goodStarts = I.good.map(g => g.a); I.goodLongest = Math.max(0, ...I.good.map(g => g.b - g.a)) }
  const needs = pieces.map(p => Math.max(1, (p.end_ms - p.start_ms) * p.speed))
  const allNeed = needs.reduce((s, n) => s + n, 0)

  type Cand = { cuts: number; score: number; vi: number; s: number; edge: boolean; slack: number }
  /** every start tried for a piece of `need` ms aimed at `target` (on all the footage), best first: only between cuts when `clean` */
  function search(need: number, target: number, clean: boolean): Cand[] {
    const all: Cand[] = []
    vids.forEach((v, vi) => {
      const I = info[vi]
      const aims = [target - offsets[vi] - need / 2, ...I.good.flatMap(g => [g.a, g.b - need, (g.a + g.b - need) / 2]),
        ...I.faces.flatMap(f => [f.a, (f.a + f.b - need) / 2]),
        ...(clean ? [] : I.cuts.flatMap(c => [c + CUT_MARGIN_MS, c - CUT_MARGIN_MS - need]))].sort((x, y) => x - y)
      for (const free of freeOf(clean ? I.shots : [{ a: 0, b: v.duration_ms }], I.used)) {
        const lo = Math.ceil(free.a), hi = Math.floor(free.b - need)
        if (hi < lo) continue
        const starts = new Set<number>([lo, hi])
        // (only the aims that can land in this stretch: the list is sorted)
        for (let i = firstAtLeast(aims, free.a - need); i < aims.length && aims[i] <= free.b; i++) {
          const aim = aims[i]
          let s = Math.min(hi, Math.max(lo, Math.round(aim)))
          // not in the middle of a word, when the words are known (and not onto one more cut)
          const w = nearest(I.wordStarts, s)
          if (w !== null && Math.abs(w - s) <= WORD_SNAP_MS && w >= lo && w <= hi && (clean || inside(I.cuts, w, w + need) <= inside(I.cuts, s, s + need))) s = w
          starts.add(s)
        }
        for (const s of starts) {
          const e = s + need
          const cuts = clean ? 0 : inside(I.cuts, s, e)
          const good = Math.min(1, near(I.good, I.goodStarts, I.goodLongest, s, e).reduce((acc, g) => acc + overlap(s, e, g) / need * g.w, 0))
          const face = Math.min(1, I.faces.reduce((acc, f) => acc + overlap(s, e, f) / need, 0))
          const far = Math.abs(offsets[vi] + s + need / 2 - target) / total
          const score = GOOD_WEIGHT * good + FACE_WEIGHT * face - far
          all.push({ cuts, score, vi, s, edge: s === lo || s === hi, slack: hi - lo })
        }
      }
    })
    // fewest cuts, then the best score (the first one found on a tie)
    return all.map((c, i) => ({ c, i })).sort((x, y) => x.c.cuts - y.c.cuts || (Math.abs(x.c.score - y.c.score) > 1e-9 ? y.c.score - x.c.score : x.i - y.i)).map(x => x.c)
  }

  /**
   * How many of the next pieces (up to LOOK_AHEAD) would still find footage, in order, after this one goes at `c`:
   * each into the smallest clean stretch it fits, else the smallest unused one (cuts and all). Counted: [filled, clean].
   */
  function ahead(k: number, c: Cand): [number, number] {
    // the free stretches once, then each placement takes the front of the one it goes into
    const lists = [false, true].map(whole => info.flatMap((I, vi) => {
      const used = [...I.used, ...(vi === c.vi ? [{ a: c.s, b: c.s + needs[k] }] : [])].sort((x, y) => x.a - y.a)
      return freeOf(whole ? [{ a: 0, b: vids[vi].duration_ms }] : I.shots, used).map(f => ({ vi, a: f.a, b: f.b }))
    }))
    let filled = 0, clean = 0
    for (let j = k + 1; j < Math.min(pieces.length, k + 1 + LOOK_AHEAD); j++) {
      const need = needs[j]
      let best: { vi: number; a: number; b: number } | null = null, isClean = false
      for (const [li, list] of lists.entries()) {
        for (const f of list) if (f.b - f.a >= need && (!best || f.b - f.a < best.b - best.a)) best = f
        if (best) { isClean = li === 0; break }
      }
      if (!best) break
      const take = { vi: best.vi, a: best.a, b: best.a + need }
      for (const list of lists)                                     // that footage is used in both lists now
        for (let i = list.length - 1; i >= 0; i--) {
          const f = list[i]
          if (f.vi !== take.vi || f.b <= take.a || f.a >= take.b) continue
          list.splice(i, 1, ...[{ vi: f.vi, a: f.a, b: take.a }, { vi: f.vi, a: take.b, b: f.b }].filter(x => x.b > x.a))
        }
      filled++; if (isClean) clean++
    }
    return [filled, clean]
  }


  const out: Moment[] = []
  let before = 0
  for (let k = 0; k < pieces.length; k++) {
    const need = needs[k]
    const target = (before + need / 2) / allNeed * total             // where this piece's share of the footage is
    before += need
    // a clean stretch between cuts first; when there is none long enough anywhere (a long piece on a video with
    // many cuts), the unused stretch with the fewest cuts inside: dropping from the end is only for footage run out
    let cands = search(need, target, true)
    if (!cands.length) cands = search(need, target, false)
    if (!cands.length) break
    // keep room for the pieces still to come: the best start unless another leaves room for more of them (tried: the
    // next best ones, and the ones packed against an edge of the tightest stretches)
    let pick = cands[0]
    if (k + 1 < pieces.length) {
      const want = Math.min(LOOK_AHEAD, pieces.length - k - 1)
      let got = ahead(k, pick)
      if (got[0] < want || got[1] < got[0]) {
        const tight = cands.filter(c => c.edge).sort((x, y) => x.slack - y.slack).slice(0, TRIED)
        for (const c of [...cands.slice(1, TRIED), ...tight]) {
          const g = ahead(k, c)
          if (g[0] > got[0] || (g[0] === got[0] && g[1] > got[1])) { pick = c; got = g }
        }
      }
    }
    const { vi, s } = pick
    const I = info[vi]
    I.used.push({ a: s, b: s + need })
    I.used.sort((x, y) => x.a - y.a)
    out.push({ video_id: vids[vi].id, source_ms: s })
  }
  return out
}

/** how many of the sorted cuts lie inside (a, b), or within the margin of it */
function inside(cuts: number[], a: number, b: number): number {
  const at = (t: number) => { let lo = 0, hi = cuts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (cuts[m] <= t) lo = m + 1; else hi = m } return lo }
  return Math.max(0, at(b + CUT_MARGIN_MS - 1) - at(a - CUT_MARGIN_MS))
}

/** the parts (sorted by start) that can overlap [s, e] */
function near<T extends Span>(parts: T[], starts: number[], longest: number, s: number, e: number): T[] {
  const out: T[] = []
  for (let i = firstAtLeast(starts, s - longest); i < parts.length && parts[i].a < e; i++) out.push(parts[i])
  return out
}

/** the index of the sorted list's first value >= t */
function firstAtLeast(sorted: number[], t: number): number {
  let lo = 0, hi = sorted.length
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < t) lo = m + 1; else hi = m }
  return lo
}

/** the sorted list's value closest to t, or null */
function nearest(sorted: number[], t: number): number | null {
  if (!sorted.length) return null
  let lo = 0, hi = sorted.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (sorted[mid] < t) lo = mid + 1
    else hi = mid
  }
  const c = sorted[lo], p = lo > 0 ? sorted[lo - 1] : null
  return p !== null && t - p <= c - t ? p : c
}

// ── Talking videos: one unbroken stretch ─────────────────────────────────────────────────────────────────────────

/** a gap between words this long is a pause */
const PAUSE_MS = 500
/** how much each thing counts when choosing the stretch (the number of pieces that fit comes before all of them) */
const TALK = { start: 2, end: 1, good: 3, face: 1, cut: 1 }

/**
 * One stretch of one video for all the pieces, at normal speed: piece i starts in the video where piece i-1 ended
 * (piece.speed is not used: a person talking plays at 1). Where it starts: as many pieces fit whole as can; then at
 * the start of a sentence or after a pause, ending in a pause, when the words are known; high in the good parts and
 * where the face is seen, when known; across the fewest cuts of the video. Nothing known: the longest video's start.
 * A video shorter than the template: only the pieces that fit whole.
 */
export const pickTalking: PickMoments = (pieces, videos) => {
  if (!pieces.length) return []
  const p0 = pieces[0].start_ms
  const ends = pieces.map(p => p.end_ms - p0)                           // where each piece ends, from the stretch's start
  const best = Math.max(0, ...videos.flatMap(v => v.good.map(g => g.score)))
  let pick: { n: number; score: number; dur: number; vi: number; s: number } | null = null
  videos.forEach((v, vi) => {
    if (!(v.duration_ms > 0)) return
    const words = [...v.words].filter(w => w.end_ms > w.start_ms).sort((a, b) => a.start_ms - b.start_ms)
    // sentence starts: the first word, a word after a pause, a word after one ending a sentence
    const starts = words.filter((w, i) => i === 0 || w.start_ms - words[i - 1].end_ms >= PAUSE_MS || /[.?!।]["')\]]*$/.test(words[i - 1].text.trim())).map(w => w.start_ms)
    const cuts = [...new Set(v.cuts.filter(c => c > 0 && c < v.duration_ms))].sort((a, b) => a - b)
    const good = best > 0 ? v.good.filter(g => g.end_ms > g.start_ms && g.score > 0) : []
    const faces = faceRuns(v)
    const cands = new Set<number>([0, ...starts, ...good.map(g => g.start_ms), ...faces.map(f => f.a), ...cuts.map(c => c + CUT_MARGIN_MS)])
    for (const raw of cands) {
      const s = Math.round(raw)
      const n = ends.filter(e => s + e <= v.duration_ms).length
      if (s < 0 || n === 0) continue
      const e = s + ends[n - 1]
      let score = 0
      if (words.length) {
        score += TALK.start * (starts.includes(s) ? 1 : 0)
        // the end in a pause (or at least between two words)
        const after = words.find(w => w.end_ms > e), prev = [...words].reverse().find(w => w.end_ms <= e)
        const between = !after || after.start_ms >= e
        const gap = (after ? after.start_ms : Infinity) - (prev ? prev.end_ms : -Infinity)
        score += TALK.end * (between ? (gap >= PAUSE_MS ? 1 : 0.3) : 0)
      }
      score += TALK.good * Math.min(1, good.reduce((a, g) => a + overlap(s, e, { a: g.start_ms, b: g.end_ms }) / (e - s) * g.score / best, 0))
      score += TALK.face * Math.min(1, faces.reduce((a, f) => a + overlap(s, e, f) / (e - s), 0))
      score -= TALK.cut * cuts.filter(c => c > s + CUT_MARGIN_MS && c < e - CUT_MARGIN_MS).length
      const better = !pick || n > pick.n || (n === pick.n && (score > pick.score + 1e-9 || (Math.abs(score - pick.score) <= 1e-9 &&
        (v.duration_ms > pick.dur || (v.duration_ms === pick.dur && s < pick.s && vi === pick.vi)))))
      if (better) pick = { n, score, dur: v.duration_ms, vi, s }
    }
  })
  if (!pick) return []
  const { n, vi, s } = pick as { n: number; vi: number; s: number }
  return pieces.slice(0, n).map(p => ({ video_id: videos[vi].id, source_ms: s + p.start_ms - p0 }))
}
