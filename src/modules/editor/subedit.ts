// ── Sub-edit in the editor: a plan made on the server, laid into the clip here ──
// Sub-edit (the iPhone app's engine, moved to the website) reads a clip once on the worker — faces, lips, voices,
// hands, the crowd — and keeps the reading (its "cast") with the clip. Raj's planner turns a cast and the person's
// choices into the edit. It runs on our server only (owner's rule, 27 Dec 2026: only the reader may run on a user's
// device): every choice in the editor's Sub-edit panel (components/editor/SubEditPanel.tsx) is sent to
// /api/clips/[clipId]/subedit/plan, which plans from the reading and answers with the finished parts
// (server/services/subeditPlan.ts, made as the worker makes them). The reading never comes to the page, and nothing
// here plans: this only lays a finished plan into the clip.
//
//   vertical → 'vertical'          one crop on the whole screen
//   split    → 'split'             two equal rows, the talker on top
//   trio     → 'trio'              three equal rows, the talker in the middle
//   wide     → 'frame_blur_fill'   the group shown whole on a blurred copy of the shot
//
// Only the main video's own framing is replaced (its four layouts, not locked, not hidden); B-roll and videos on top,
// photos, a frame with media in it (Screen + face cam), parts the person locked stay where they are, and the plan is
// cut around them (backend src/jobs/subedit_clip.ts replaceable / fitAround — KEEP IN STEP). The parts are laid in one
// step (Undo takes the whole plan back, with the choices that made it).

import { create } from 'zustand'
// (the browser may take only the planner's types and its two defaults: scripts/check-no-planner.mjs)
import { CUTAWAY_MS, DEFAULT_OPTIONS } from '@/server/subedit/types'
import type { AutoReason, CastPerson, CheckReport, ManualCutaway, SubEditOptions } from '@/server/subedit/types'
import type { PlanKey, PlanPart, PlanResult, ReadingSummary, ShotHere, SubEditMark } from '@/lib/subeditPlan'
import type { SegmentLocal } from '@chai-cut/shared'
import { trimMap } from '@/lib/trims'
import type { Range } from '@/lib/cuts'
import type { SegmentRow } from './loadRows'
import { isShot } from './shots'
import type { KeyframeMap } from './store'
import { toSourceState, toTimelineState, type TimedState } from './trimState'
import { rowsToLocal } from './utils'

export { CUTAWAY_MS, DEFAULT_OPTIONS }
export type { AutoReason, CastPerson, CheckReport, PlanResult, ReadingSummary, ShotHere, SubEditMark, SubEditOptions }

/** A part shorter than this (ms) is joined to the one before (a rounding sliver, never a real shot) */
const MIN_PART_MS = 40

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

type Kf = PlanKey
type Part = PlanPart

const r4 = (v: number) => Math.round(v * 10000) / 10000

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

/** Why the clip can't be planned again here (null: it can). read: the stretch of the video its reading covers */
export function cantPlan(segments: SegmentLocal[], cast: { startMs: number; endMs: number } | null, range: Range): string | null {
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
  /** The server's plan of the clip for the choices (planFor) */
  plan: PlanResult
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

/** The server's plan laid into the clip: the editor's new parts and views (timeline time) */
export function planInto(input: PlanInput): Planned {
  const { plan, mainVideoId, range } = input
  const map = input.trims.length ? trimMap(input.trims, range[0], range[1]) : null
  const timed: TimedState = { segments: input.segments, keyframes: input.keyframes, overlays: [], textOverlays: [], audioTracks: [], transitions: [] }
  // (the plan is in the video's time: the parts as they are saved, with nothing removed)
  const src = map ? toSourceState(timed, map, range[0]) : timed
  const gone = src.segments.filter(s => replaceable(s, mainVideoId))
  const goneIds = new Set(gone.map(s => s.id))
  const kept = src.segments.filter(s => !goneIds.has(s.id) && !isShot(s, mainVideoId))

  const { report } = plan
  const fresh = fitAround(plan.parts, kept)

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

/** The shot at a moment of the video (source ms), from the plan's shots (as the planner's shotAt finds it) */
export function shotIn(shots: readonly ShotHere[], srcMs: number): ShotHere | null {
  if (!shots.length) return null
  let k = 0
  while (k + 1 < shots.length && shots[k + 1].startMs <= srcMs) k++
  return shots[k]
}

// ── Asking the server ──

/** The same choices always written the same way (the key plans are kept under) */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).filter(k => (v as Record<string, unknown>)[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(v)
}
const planKey = (clipId: string, range: Range, options: SubEditOptions) => `${clipId}|${Math.round(range[0])}|${Math.round(range[1])}|${stable(options)}`

// Plans asked for while the editor is open, by clip, stretch and choices: a choice made again (Undo, back and forth)
// needs no new request. The finished ones are kept apart so the panel can draw them at once.
const PLANS_KEPT = 60
const asking = new Map<string, Promise<PlanResult>>()
const planned = new Map<string, PlanResult>()

function keep(key: string, r: PlanResult) {
  planned.delete(key); planned.set(key, r)
  while (planned.size > PLANS_KEPT) planned.delete(planned.keys().next().value!)
}

/** A plan already made (null: not yet asked, or still on its way) */
export function planMade(clipId: string, range: Range, options: SubEditOptions): PlanResult | null {
  return planned.get(planKey(clipId, range, options)) ?? null
}
/** Keeps a plan as if the server had made it (the panel's tests) */
export function keepPlan(clipId: string, range: Range, options: SubEditOptions, r: PlanResult) { keep(planKey(clipId, range, options), r) }

async function post<T>(clipId: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/clips/${clipId}/subedit/plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' })
  const d = await res.json().catch(() => ({})) as T & { error?: string }
  if (!res.ok) throw Object.assign(new Error(d.error ?? 'Sub-edit couldn’t plan this just now. Try again.'), { status: res.status })
  return d
}

/** The server's plan of the clip [range: the video's ms] for these choices (asked once, then kept) */
export function planFor(clipId: string, range: Range, options: SubEditOptions): Promise<PlanResult> {
  const key = planKey(clipId, range, options)
  const done = planned.get(key)
  if (done) return Promise.resolve(done)
  let p = asking.get(key)
  if (!p) {
    p = post<{ plans: PlanResult[] }>(clipId, { range, options: [options] }).then(d => { keep(key, d.plans[0]); return d.plans[0] })
    p.finally(() => asking.delete(key)).catch(() => {})
    asking.set(key, p)
  }
  return p
}

/**
 * Plans asked for ahead (choices the person is likely to make next: the other footage styles, the other "talks for a
 * long time"), in one request, so they are laid at once when chosen. Quiet: a failure only means asking later.
 */
export function planAhead(clipId: string, range: Range, options: SubEditOptions): void {
  const next: SubEditOptions[] = []
  for (const style of ['auto', 'film', 'podcast'] as const) if ((options.style ?? 'auto') !== style) next.push({ ...options, style })
  next.push({ ...options, follow: options.follow === 'talking' ? 'people' : 'talking' })
  const wanted = next.filter(o => { const k = planKey(clipId, range, o); return !planned.has(k) && !asking.has(k) })
  if (!wanted.length) return
  const p = post<{ plans: PlanResult[] }>(clipId, { range, options: wanted }).then(d => { wanted.forEach((o, i) => keep(planKey(clipId, range, o), d.plans[i])); return d.plans })
  wanted.forEach((o, i) => {
    const key = planKey(clipId, range, o)
    const one = p.then(all => all[i])
    one.finally(() => asking.delete(key)).catch(() => {})
    asking.set(key, one)
  })
  p.catch(() => {})
}

/** A click on someone at a moment of the video (source ms), as a cutaway to them (null: not seen clearly there) */
export async function cutawayFor(clipId: string, range: Range, options: SubEditOptions, person: number, atMs: number): Promise<ManualCutaway | null> {
  const d = await post<{ cutaway: ManualCutaway | null }>(clipId, { range, options: [options], tap: { person, atMs } })
  return d.cutaway ?? null
}
