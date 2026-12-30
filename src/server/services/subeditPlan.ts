// ── Sub-edit planned on the server ──
// The owner's rule (27 Dec 2026, "Sub-edit: the device reads, the server plans"): only the reader may run on a user's
// device; the planner — Raj's, from the iPhone app (src/server/subedit, a copy made by scripts/sync-subedit.mjs) — runs
// on our servers only. The editor's Sub-edit panel sends the person's choices (the route
// /api/clips/[clipId]/subedit/plan) and gets the finished parts back; the clip's reading never leaves the server.
//
// Pure (no database): the route loads the reading (subjects.ts subEditCast) and calls these. The worker (the clip
// board's Sub-edit button, Make my clips) has no planner of its own either: it sends its reading to
// /api/internal/subedit/plan with a key both share (SUBEDIT_PLAN_KEY) and saves the parts it gets back — one planner,
// here (the note's "one copy", 28 Dec 2026).
//
// The parts are made exactly as the worker makes them when it saves a plan (backend src/jobs/subedit_clip.ts toClip —
// KEEP IN STEP), so a clip planned here and a clip planned by the worker are the same:
//
//   vertical → 'vertical'          one crop on the whole screen
//   split    → 'split'             two equal rows, the talker on top
//   trio     → 'trio'              three equal rows, the talker in the middle
//   wide     → 'frame_blur_fill'   the group shown whole on a blurred copy of the shot

import { timingSafeEqual } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import type { LayoutType } from '@chai-cut/shared'
import { simplify } from '@/server/subedit/apply'
import { shotsOf, shotStarts } from '@/server/subedit/presence'
import { shotAt, tapAt, type ShotHere } from '@/server/subedit/shots'
import { DEFAULT_OPTIONS, type Cast, type ManualCutaway, type PlanSection, type SubEditOptions, type ViewLayout } from '@/server/subedit/types'
import { fixedOptions, fixesOn, planFixed } from './subeditFixes'
import type { PlanPart, PlanResult, ReadingSummary, SubEditMark } from '@/lib/subeditPlan'

/** The reel Sub-edit plans for (the worker plans for the same: backend jobs/subedit_job.ts CANVAS) */
export const CANVAS_AR = 9 / 16
/** How far the thinned crop may stray from the planned one (fractions of the source): Raj's toReframe */
const THIN_TOLERANCE = 0.0015
/** A part shorter than this (ms) is joined to the one before (a rounding sliver, never a real shot) */
const MIN_PART_MS = 40

const LAYOUT_OF: Record<ViewLayout, LayoutType> = {
  vertical: 'vertical',
  split: 'split',
  trio: 'trio',
  wide: 'frame_blur_fill',
}

const r4 = (v: number) => Math.round(v * 10000) / 10000

/**
 * The plan as parts in source clip time (0 = the clip's start in the video). clipStartMs / clipEndMs: the clip's
 * stretch of the video (the plan's times are the video's). End to end, in order, each at least MIN_PART_MS long.
 */
export function toParts(sections: PlanSection[], cast: Cast, clipStartMs: number, clipEndMs: number): PlanPart[] {
  const length = Math.round(clipEndMs - clipStartMs)
  const toClipMs = (src: number) => Math.min(length, Math.max(0, Math.round(src - clipStartMs)))
  const parts: PlanPart[] = []
  for (const s of [...sections].sort((a, b) => a.startMs - b.startMs)) {
    const start = toClipMs(s.startMs), end = toClipMs(s.endMs)
    if (end <= start) continue
    const times = cast.frames.slice(s.from, s.to + 1).map(f => f.t)
    // Boxes top to bottom (then left to right): the slots' order on the editor's rows
    const slots = s.slots.map((slot, k) => ({ slot, k })).sort((a, b) => a.slot.rect.y - b.slot.rect.y || a.slot.rect.x - b.slot.rect.x || a.k - b.k)
    const slotKfs = slots.map(({ slot }) => {
      const keys = slot.path.map((b, k) => ({ tMs: toClipMs(times[Math.min(k, times.length - 1)] ?? s.startMs), x: b.x, y: b.y, w: b.w, h: b.h }))
      return simplify(keys, THIN_TOLERANCE).map(k => ({ t_ms: k.tMs, x: r4(k.x), y: r4(k.y), w: r4(k.w), h: r4(k.h) }))
    })
    const mark: SubEditMark = {
      people: s.people, around: s.around, slots: slots.map(({ slot }) => slot.person), srcStartMs: Math.round(s.startMs),
      ...(s.talker !== undefined ? { talker: s.talker } : {}),
      ...(s.cutaway ? { cutaway: { who: s.cutaway.who, ...(s.cutaway.auto ? { auto: s.cutaway.auto } : {}) } } : {}),
      ...(s.film ? { film: true } : {}),
      ...(s.whole ? { whole: s.whole } : {}),
      ...(s.chosen ? { chosen: true } : {}),
    }
    parts.push({ start_ms: start, end_ms: end, layout: LAYOUT_OF[s.layout], slotKfs, subedit: mark })
  }
  const out: PlanPart[] = []
  for (const p of parts) {
    const prev = out[out.length - 1]
    if (prev) p.start_ms = prev.end_ms
    if (p.end_ms - p.start_ms < MIN_PART_MS) {
      if (prev) prev.end_ms = Math.max(prev.end_ms, p.end_ms)
      continue
    }
    out.push(p)
  }
  if (out.length) {
    out[0].start_ms = 0
    out[out.length - 1].end_ms = length
  }
  return out
}

/** Every camera shot of the clip and who is seen in it with these choices (as Raj's shotAt finds the one at a moment) */
export function shotsFor(cast: Cast, opts: SubEditOptions): ShotHere[] {
  if (!cast.frames.length) return []
  const starts = shotStarts(cast, shotsOf(cast).shots)
  return starts.map(t => shotAt(cast, t, opts)).filter((s): s is ShotHere => !!s)
}

/** The clip [range: the video's ms] planned from its reading with these choices: its parts and the check */
export function planParts(cast: Cast, opts: SubEditOptions, range: [number, number]): Pick<PlanResult, 'parts' | 'report'> {
  const { sections, report } = planFixed(cast, opts, CANVAS_AR)
  return { parts: toParts(sections, cast, range[0], range[1]), report }
}

/** The same, with the clip's shots too (the editor's panel) */
export function planClip(cast: Cast, opts: SubEditOptions, range: [number, number]): PlanResult {
  return { ...planParts(cast, opts, range), shots: shotsFor(cast, fixedOptions(cast, opts, fixesOn())) }
}

/** A click on someone in the shot at atMs (the video's ms), as a cutaway to them (null: not seen clearly in that shot) */
export function cutawayAt(cast: Cast, opts: SubEditOptions, atMs: number, person: number): ManualCutaway | null {
  const here = shotAt(cast, atMs, opts)
  return here ? tapAt(cast, here, person, atMs, opts) : null
}

/** What the editor may see of a reading: the stretch it covers and who is in it (never the frames) */
export function summaryOf(cast: Cast): ReadingSummary {
  return {
    startMs: cast.startMs, endMs: cast.endMs,
    people: cast.people.map(p => ({ id: p.id, seenMs: p.seenMs, alive: p.alive, bestMs: p.bestMs, bestBox: p.bestBox })),
  }
}

// ── The choices a page sends, checked ──

const MAX_LIST = 200
const int = (v: unknown, lo = 0, hi = 1e9): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null)
const unit = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= -0.5 && v <= 1.5 ? v : null)
const ints = (v: unknown): number[] | null => {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > MAX_LIST) return null
  const out = v.map(x => int(x))
  return out.every(x => x !== null) ? out as number[] : null
}

/** A page's choices as the planner's (null: not choices: anything out of shape or too large is refused) */
export function cleanOptions(raw: unknown): SubEditOptions | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const follow = o.follow === undefined ? DEFAULT_OPTIONS.follow : o.follow
  if (follow !== 'people' && follow !== 'talking') return null
  const style = o.style === undefined ? undefined : o.style
  if (style !== undefined && style !== 'auto' && style !== 'film' && style !== 'podcast') return null
  const exclude = ints(o.exclude), include = ints(o.include), skip = ints(o.skipCutaways)
  if (!exclude || !include || !skip) return null
  let merge: [number, number][] = []
  if (o.merge !== undefined) {
    if (!Array.isArray(o.merge) || o.merge.length > MAX_LIST) return null
    for (const m of o.merge) {
      if (!Array.isArray(m) || m.length !== 2) return null
      const a = int(m[0]), b = int(m[1])
      if (a === null || b === null) return null
      merge.push([a, b])
    }
  }
  const only = o.only === undefined || o.only === null ? null : int(o.only)
  if (o.only != null && only === null) return null
  let shots: Record<string, number | 'wide'> | undefined
  if (o.shots !== undefined) {
    if (!o.shots || typeof o.shots !== 'object' || Array.isArray(o.shots)) return null
    const entries = Object.entries(o.shots as Record<string, unknown>)
    if (entries.length > MAX_LIST * 5) return null
    shots = {}
    for (const [k, v] of entries) {
      if (!/^\d{1,10}$/.test(k)) return null
      if (v === 'wide') shots[k] = 'wide'
      else { const p = int(v); if (p === null) return null; shots[k] = p }
    }
  }
  let cutaways: ManualCutaway[] | undefined
  if (o.cutaways !== undefined) {
    if (!Array.isArray(o.cutaways) || o.cutaways.length > MAX_LIST) return null
    cutaways = []
    for (const c of o.cutaways) {
      if (!c || typeof c !== 'object') return null
      const r = c as Record<string, unknown>
      const atMs = int(r.atMs), p = int(r.p), x = unit(r.x), y = unit(r.y)
      if (atMs === null || p === null || x === null || y === null) return null
      const ms = r.ms === undefined ? undefined : int(r.ms, 100, 30_000)
      if (ms === null) return null
      cutaways.push({ atMs, p, x, y, ...(ms !== undefined ? { ms } : {}) })
    }
  }
  const cutawayMs = o.cutawayMs === undefined ? undefined : int(o.cutawayMs, 100, 30_000)
  if (cutawayMs === null) return null
  if (o.autoCutaways !== undefined && typeof o.autoCutaways !== 'boolean') return null
  merge = merge.slice(0, MAX_LIST)
  return {
    ...DEFAULT_OPTIONS,
    follow, exclude, merge, only, include,
    ...(style !== undefined ? { style } : {}),
    ...(shots ? { shots } : {}),
    ...(cutaways ? { cutaways } : {}),
    ...(cutawayMs !== undefined ? { cutawayMs } : {}),
    ...(o.autoCutaways !== undefined ? { autoCutaways: o.autoCutaways as boolean } : {}),
    ...(o.skipCutaways !== undefined ? { skipCutaways: skip } : {}),
  }
}

// ── How often one person may plan ──
// A change of choice is one request; holding a key down or a stuck page must not keep the server planning. Per
// server, in memory: generous for a person clicking (and the panel asks ahead for a few likely choices).

const WINDOW_MS = 30_000
const PER_WINDOW = 120
const asked = new Map<string, number[]>()

/** True when this person may plan `count` more times now (and counts them) */
export function mayPlan(userId: string, count = 1, now = Date.now()): boolean {
  const recent = (asked.get(userId) ?? []).filter(t => now - t < WINDOW_MS)
  if (recent.length + count > PER_WINDOW) { asked.set(userId, recent); return false }
  for (let i = 0; i < count; i++) recent.push(now)
  asked.set(userId, recent)
  if (asked.size > 5000) for (const [k, v] of asked) if (!v.some(t => now - t < WINDOW_MS)) asked.delete(k)
  return true
}

// ── The worker's requests ──

/** The most a worker's request may hold, unpacked (a reading of a long clip is a few MB) */
export const MAX_READING_BYTES = 64 * 1024 * 1024

/** The worker's key is the one this server was given (SUBEDIT_PLAN_KEY), compared in constant time. No key set: none is */
export function planKeyOk(header: string | null, key: string | undefined = process.env.SUBEDIT_PLAN_KEY): boolean {
  const want = key?.trim()
  if (!want || want.length < 24 || !header?.startsWith('Bearer ')) return false
  const got = Buffer.from(header.slice(7).trim()), exp = Buffer.from(want)
  return got.length === exp.length && timingSafeEqual(got, exp)
}

/** A worker's request body: JSON, gzipped when it says so; null when it's too large or not JSON */
export function readWorkerBody(raw: Buffer, encoding: string | null): unknown {
  try {
    const text = encoding?.toLowerCase() === 'gzip' ? gunzipSync(raw, { maxOutputLength: MAX_READING_BYTES }) : raw
    if (text.length > MAX_READING_BYTES) return null
    return JSON.parse(text.toString('utf8'))
  } catch { return null }
}

/** A reading as the worker sent it, if it has the planner's shape (the worker made it: only its shape is checked) */
export function asCast(v: unknown): Cast | null {
  const c = v as Partial<Cast> | null
  if (!c || typeof c !== 'object' || !Array.isArray(c.frames) || !Array.isArray(c.people) || !Array.isArray(c.cuts)) return null
  if (![c.fps, c.width, c.height, c.startMs, c.endMs].every(n => typeof n === 'number' && Number.isFinite(n))) return null
  return c as Cast
}
