// ── Sub-edit in the editor: plan again from the clip's reading, in the browser ──
// Sub-edit (the iPhone app's engine, moved to the website) reads a clip once on the worker — faces, lips, voices,
// hands, the crowd — and keeps the reading (its "cast") with the clip. Raj's planner (src/lib/subedit, a copy of the
// iPhone's: scripts/sync-subedit.mjs) turns a cast and the person's choices into the edit in milliseconds, so every
// choice in the editor's Sub-edit panel (components/editor/SubEditPanel.tsx) plans the clip again at once, here.
//
// This turns the plan into the editor's parts exactly as the worker does when it saves one (backend
// src/jobs/subedit_clip.ts toClip / replaceable / fitAround — KEEP IN STEP), so a clip planned here and a clip planned
// by the worker are the same:
//
//   vertical → 'vertical'          one crop on the whole screen
//   split    → 'split'             two equal rows, the talker on top
//   trio     → 'trio'              three equal rows, the talker in the middle
//   wide     → 'frame_blur_fill'   the group shown whole on a blurred copy of the shot
//
// Only the main video's own framing is replaced (its four layouts, not locked, not hidden); B-roll and videos on top,
// photos, a frame with media in it (Screen + face cam), parts the person locked stay where they are, and the plan is
// cut around them. The parts are laid in one step (Undo takes the whole plan back, with the choices that made it).

import { create } from 'zustand'
import { DEFAULT_OPTIONS, subEdit, type AutoReason, type Cast, type CheckReport, type PlanSection, type SubEditOptions, type ViewLayout } from '@/lib/subedit'
import { simplify } from '@/lib/subedit/apply'
import type { LayoutType, SegmentLocal } from '@chai-cut/shared'
import { trimMap } from '@/lib/trims'
import type { Range } from '@/lib/cuts'
import type { SegmentRow } from './loadRows'
import { isShot } from './shots'
import type { KeyframeMap } from './store'
import { toSourceState, toTimelineState, type TimedState } from './trimState'
import { rowsToLocal } from './utils'

export { DEFAULT_OPTIONS, type AutoReason, type Cast, type CheckReport, type SubEditOptions }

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

/** What a part is to Sub-edit (saved beside it: segments.subedit — backend subedit_clip.ts SubEditMark) */
export interface SubEditMark {
  people: number[]
  around: number[]
  /** Who each slot follows, top to bottom (null: the whole group, or nobody) */
  slots: (number | null)[]
  talker?: number | null
  cutaway?: { who: number | null; auto?: AutoReason }
  film?: boolean
  whole?: 'title' | 'spread'
  chosen?: boolean
  srcStartMs: number
}

/** What Sub-edit keeps with the clip (clips.subedit): the person's choices and where the reading is */
export interface SubEditSaved {
  options?: Partial<SubEditOptions>
  /** The cast's file in storage (the worker's), the reader that made it, when it was planned */
  cast?: string
  reader?: number
  plannedAt?: string
}

/** Sub-edit's choices for the open clip (null: never Sub-edited). Part of Undo (history.ts) and of the save */
export const useSubEditStore = create<{ options: SubEditOptions | null }>(() => ({ options: null }))

/** People are called A, B, C… by their number in the reading (as on the iPhone) */
export const label = (id: number) => (id < 26 ? String.fromCharCode(65 + id) : `P${id + 1}`)

/** The choices with the defaults filled in */
export function withDefaults(o: Partial<SubEditOptions> | null | undefined): SubEditOptions {
  return { ...DEFAULT_OPTIONS, ...(o ?? {}) }
}

interface Kf { t_ms: number; x: number; y: number; w: number; h: number }
interface Part { start_ms: number; end_ms: number; layout: LayoutType; slotKfs: Kf[][]; subedit: SubEditMark }

const r4 = (v: number) => Math.round(v * 10000) / 10000

/**
 * The plan as parts in source clip time (0 = the clip's start in the video). clipStartMs / clipEndMs: the clip's
 * stretch of the video (the plan's times are the video's). End to end, in order, each at least MIN_PART_MS long.
 */
export function toParts(sections: PlanSection[], cast: Cast, clipStartMs: number, clipEndMs: number): Part[] {
  const length = Math.round(clipEndMs - clipStartMs)
  const toClipMs = (src: number) => Math.min(length, Math.max(0, Math.round(src - clipStartMs)))
  const parts: Part[] = []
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
  const out: Part[] = []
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

/** The crop a slot shows at clip ms t: linear between keys, held before the first and after the last */
function viewAt(kfs: Kf[], t: number): Kf {
  if (t <= kfs[0].t_ms) return { ...kfs[0], t_ms: t }
  for (let i = 1; i < kfs.length; i++) {
    const a = kfs[i - 1], b = kfs[i]
    if (t <= b.t_ms) {
      const f = (t - a.t_ms) / Math.max(1, b.t_ms - a.t_ms)
      return { t_ms: t, x: r4(a.x + (b.x - a.x) * f), y: r4(a.y + (b.y - a.y) * f), w: r4(a.w + (b.w - a.w) * f), h: r4(a.h + (b.h - a.h) * f) }
    }
  }
  return { ...kfs[kfs.length - 1], t_ms: t }
}

/** A part cut to [from, to]: its keys inside, and the crop it shows at each new edge (so nothing moves) */
function cutPart(p: Part, from: number, to: number): Part {
  return { ...p, start_ms: from, end_ms: to, slotKfs: p.slotKfs.map(kfs => [viewAt(kfs, from), ...kfs.filter(k => k.t_ms > from && k.t_ms < to), viewAt(kfs, to)]) }
}

/** The plan's parts with the kept parts' stretches taken out (a part split around one in its middle) */
export function fitAround(parts: Part[], kept: ReadonlyArray<{ start_ms: number; end_ms: number }>): Part[] {
  const holes = [...kept].sort((a, b) => a.start_ms - b.start_ms)
  const out: Part[] = []
  for (const p of parts) {
    let pieces: Array<[number, number]> = [[p.start_ms, p.end_ms]]
    for (const h of holes) {
      pieces = pieces.flatMap(([a, b]) => {
        if (h.end_ms <= a || h.start_ms >= b) return [[a, b] as [number, number]]
        return [...(h.start_ms > a ? [[a, h.start_ms] as [number, number]] : []), ...(h.end_ms < b ? [[h.end_ms, b] as [number, number]] : [])]
      })
    }
    for (const [a, b] of pieces) if (b - a >= MIN_PART_MS) out.push(a === p.start_ms && b === p.end_ms ? p : cutPart(p, a, b))
  }
  return out
}

const OWN_LAYOUTS = new Set<string>(['vertical', 'split', 'trio', 'horizontal', 'frame_blur_fill'])

/** Sub-edit may replace this part: the main video's own framing, in one of its layouts, not locked or hidden */
export function replaceable(seg: SegmentLocal, mainVideoId: string | null): boolean {
  if (seg.locked || seg.hidden || seg.lane || seg.video_offset_ms != null || isShot(seg, mainVideoId)) return false
  if (!OWN_LAYOUTS.has(seg.layout)) return false
  if (seg.speed != null && Math.abs(Number(seg.speed) - 1) > 0.001) return false
  if (seg.frame?.items?.length) return false
  return seg.crop_boxes.every(b => (!b.source_video_id || b.source_video_id === mainVideoId) && !b.image_path)
}

/** Why the clip can't be planned again here (null: it can) */
export function cantPlan(segments: SegmentLocal[], cast: Cast | null, range: Range): string | null {
  if (!cast) return null
  // (a video put in between moves the clip's time away from the video's: the plan wouldn't line up)
  if (segments.some(s => s.video_offset_ms != null)) return 'This clip has a video put in between, so Sub-edit can’t plan it again here. Take that video out to use Sub-edit.'
  if (range[0] < cast.startMs - 100 || range[1] > cast.endMs + 100) return 'The clip’s start or end moved since it was read. Read the clip again to plan the new part too.'
  return null
}

export interface PlanInput {
  /** The editor's parts and views as they are (timeline time) */
  segments: SegmentLocal[]
  keyframes: KeyframeMap
  /** Removed parts of the clip (source ms) and the clip's stretch of the video now */
  trims: Range[]
  range: Range
  mainVideoId: string | null
  cast: Cast
  options: SubEditOptions
}

export interface Planned {
  segments: SegmentLocal[]
  keyframes: KeyframeMap
  /** The parts that went (their transitions go with them) */
  gone: string[]
  report: CheckReport
  /** How many parts the plan laid */
  laid: number
}

/** The clip planned again from its reading with these choices: the editor's new parts and views (timeline time) */
export function planInto(input: PlanInput): Planned {
  const { cast, options, mainVideoId, range } = input
  const map = input.trims.length ? trimMap(input.trims, range[0], range[1]) : null
  const timed: TimedState = { segments: input.segments, keyframes: input.keyframes, overlays: [], textOverlays: [], audioTracks: [], transitions: [] }
  // (the plan is in the video's time: the parts as they are saved, with nothing removed)
  const src = map ? toSourceState(timed, map, range[0]) : timed
  const gone = src.segments.filter(s => replaceable(s, mainVideoId))
  const goneIds = new Set(gone.map(s => s.id))
  const kept = src.segments.filter(s => !goneIds.has(s.id) && !isShot(s, mainVideoId))

  const { sections, report } = subEdit(cast, options, CANVAS_AR)
  const fresh = fitAround(toParts(sections, cast, range[0], range[1]), kept)

  // As saved rows, through the path every loaded clip takes (utils.ts rowsToLocal), so the editor sees them as it
  // sees the worker's
  const rows: SegmentRow[] = fresh.map(p => {
    const id = crypto.randomUUID()
    return {
      id, clip_id: '', start_ms: p.start_ms, end_ms: p.end_ms, layout: p.layout, sort_order: 0, frame: null, subedit: p.subedit,
      crop_boxes: p.slotKfs.map((kfs, slot) => {
        const boxId = crypto.randomUUID()
        return {
          id: boxId, segment_id: id, slot_index: slot, source_video_id: null, source_offset_ms: p.start_ms, image_path: null, volume: 1, muted: false,
          box_keyframes: kfs.map(k => ({ id: crypto.randomUUID(), box_id: boxId, ...k })),
        }
      }),
    } as SegmentRow
  })
  const laid = rowsToLocal(rows)
  const keyframes: KeyframeMap = {}
  for (const [boxId, kfs] of Object.entries(src.keyframes)) keyframes[boxId] = kfs
  for (const s of gone) for (const b of s.crop_boxes) delete keyframes[b.id]
  for (const s of laid) for (const b of s.crop_boxes) {
    keyframes[b.id] = b.keyframes.map(k => ({ id: crypto.randomUUID(), box_id: b.id, t_ms: k.t_ms, x: k.x, y: k.y, w: k.w, h: k.h }))
  }
  const segments = [...src.segments.filter(s => !goneIds.has(s.id)), ...laid]
    .sort((a, b) => a.start_ms - b.start_ms)
    .map((s, i) => ({ ...s, sort_order: i }))
  let out: TimedState = { ...src, segments, keyframes }
  if (map) out = toTimelineState(out, map, range[0])
  return { segments: out.segments, keyframes: out.keyframes, gone: [...goneIds], report, laid: laid.length }
}

/** The main video's own framing as it is (layouts, times, views), to tell whether it was changed by hand since a plan */
export function framingKey(segments: SegmentLocal[], keyframes: KeyframeMap, mainVideoId: string | null): string {
  return JSON.stringify(segments
    .filter(s => replaceable(s, mainVideoId))
    .sort((a, b) => a.start_ms - b.start_ms)
    .map(s => [s.layout, Math.round(s.start_ms / 20), Math.round(s.end_ms / 20),
      [...s.crop_boxes].sort((a, b) => a.slot_index - b.slot_index).map(b => (keyframes[b.id] ?? []).map(k => [Math.round(k.t_ms / 20), ...[k.x, k.y, k.w, k.h].map(v => Math.round(v * 500))]))]))
}

/** Problems the checker couldn't repair */
export function problemsLeft(r: CheckReport | null): number {
  return r ? Object.values(r.left).reduce((a, b) => a + b, 0) : 0
}
