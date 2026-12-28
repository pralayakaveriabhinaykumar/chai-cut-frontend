/**
 * "Use template" (spec 014), Stage 3: from what is saved about a user's video to the filler's input, and back.
 * Pure: no network, no database, no clock.
 *
 * - partOf: which part of a video is used. A clip is at most 5 minutes (MAX_CLIP_MS): a longer video is used from 5 minutes
 *   round its best saved moment, on whole seconds.
 * - partOnFrames: that part's start moved onto a frame of the video, once its frame rate is known (the export opens the clip's
 *   own video at -ss with 3 decimals: a start between two frames would put every piece a frame off).
 * - toSource: the video's reading (video_reads: whole-video times) as a SourceVideo, its times from the part's start.
 * - backToVideo: the filled clip's boxes back to the times the saved clip uses. A box of the clip's own video (no
 *   source_video_id) counts from the CLIP's start, which is its part's start: unchanged. A box of another video counts in
 *   that video's whole time: its part's start is added (worker ai_edit.ts, render.ts remapSpec, editor duplicate.ts).
 */
import type { FilledClip } from './fill'
import { sourceMs } from './timeline'
import type { SourceVideo } from './types'

/** = MAX_CLIP_MS (lib/trims.ts): the longest clip, so the longest part of one video */
export const PART_MS = 5 * 60 * 1000

export interface Part { from_ms: number; to_ms: number }
/** One row of video_reads, as the worker writes it: whole-video times, faces as shares of the upright picture */
export interface VideoRead { fps: number; width: number; height: number; cuts: number[]; faces: { t_ms: number; x: number; y: number; w: number; h: number }[] }
type Good = { start_ms: number; end_ms: number; score: number }
type Word = { start_ms: number; end_ms: number; text: string }

/** The part of a video a template is filled from: all of it up to 5 minutes, else 5 minutes round its best saved moment */
export function partOf(duration_ms: number, good: readonly Good[]): Part {
  const dur = Number.isFinite(duration_ms) && duration_ms > 0 ? Math.round(duration_ms) : 0
  if (dur <= PART_MS) return { from_ms: 0, to_ms: dur }
  const ok = good.filter(g => Number.isFinite(g.start_ms) && Number.isFinite(g.end_ms) && g.end_ms > g.start_ms && g.start_ms < dur && Number.isFinite(g.score))
  const best = ok.reduce<Good | null>((b, g) => !b || g.score > b.score || (g.score === b.score && g.start_ms < b.start_ms) ? g : b, null)
  if (!best) return { from_ms: 0, to_ms: PART_MS }
  const mid = (Math.max(0, best.start_ms) + Math.min(dur, best.end_ms)) / 2
  const from = Math.min(dur - PART_MS, Math.max(0, Math.round((mid - PART_MS / 2) / 1000) * 1000))
  return { from_ms: from, to_ms: from + PART_MS }
}

/** The part with its start on a frame of the video (the frame at or before it: never outside the video), same length or less */
export function partOnFrames(part: Part, fps: number): Part {
  const frame = Math.floor(part.from_ms * fps / 1000 + 1e-6)
  const from = sourceMs(frame, fps)
  return { from_ms: from, to_ms: Math.max(from, part.to_ms - Math.max(0, part.from_ms - from)) }
}

/** What the filler takes for one video: its part only, times from the part's start */
export function toSource(video: { id: string; duration_ms: number }, read: VideoRead, words: readonly Word[], good: readonly Good[], part: Part): SourceVideo {
  const from = part.from_ms, to = Math.min(part.to_ms, video.duration_ms)
  const inside = (t: number) => t >= from && t <= to
  const sorted = <T,>(v: T[], at: (x: T) => number) => v.sort((a, b) => at(a) - at(b))
  return {
    id: video.id,
    duration_ms: Math.max(0, to - from),
    width: read.width,
    height: read.height,
    // (a word across either edge is left out: half a word would be cut)
    words: sorted(words.filter(w => w.start_ms >= from && w.end_ms <= to && w.end_ms > w.start_ms).map(w => ({ start_ms: w.start_ms - from, end_ms: w.end_ms - from, text: w.text })), w => w.start_ms),
    // (the part's own start is not a change of picture inside it)
    cuts: sorted(read.cuts.filter(c => c > from && c < to).map(c => c - from), c => c),
    faces: sorted(read.faces.filter(f => inside(f.t_ms)).map(f => ({ t_ms: f.t_ms - from, x: f.x, y: f.y, w: f.w, h: f.h })), f => f.t_ms),
    good: sorted(good.filter(g => g.end_ms > from && g.start_ms < to).map(g => ({ start_ms: Math.max(g.start_ms, from) - from, end_ms: Math.min(g.end_ms, to) - from, score: g.score })), g => g.start_ms),
  }
}

/** The filled clip with its boxes in the saved clip's times. parts: every video's part, the clip's own included */
export function backToVideo(filled: FilledClip, parts: readonly ({ video_id: string } & Part)[]): FilledClip {
  const partOfVideo = (id: string) => {
    const p = parts.find(x => x.video_id === id)
    if (!p) throw new Error(`No part given for video ${id}`)
    return p
  }
  partOfVideo(filled.video_id)
  return {
    ...filled,
    save: {
      ...filled.save,
      segments: filled.save.segments.map(s => ({
        ...s,
        crop_boxes: s.crop_boxes.map(b => b.source_video_id && !b.image_path
          ? { ...b, source_offset_ms: b.source_offset_ms + partOfVideo(b.source_video_id).from_ms }
          : b),
      })),
    },
  }
}
