/**
 * "Use template" (spec 014), Stage 2: the template's slots -> pieces on whole frames of the export.
 *
 * Whole frames: each cut goes on the frame nearest the reel's own (within half a frame). The times in ms the clip is
 * saved with are what the export counts frames from, and it counts a length that rounds UP past n frames as n + 1
 * (measured with ffmpeg, 28 Dec 2026: render.py trims a part to its length in ms; Stage 0 clip B came out a frame late
 * from one such piece, two from two). So every piece's length in ms is at most its frames, never over: each cut's ms is
 * the frame's time rounded down, and kept at or below where the piece before allows. Then any first N pieces export
 * exactly their frames, at any speed.
 *
 * Beats: a reel that cuts to its music keeps its own distance from cut to beat (r14 cuts ~90 ms before each beat).
 * With the user's song (its beats in clip time), each cut moves with its nearest beat to that beat's nearest one in
 * the song, keeping the distance; a cut with no beat of the song within half a beat keeps its time.
 */
import type { ReelTemplate } from './template'
import type { Piece, PlanTimeline } from './types'

/** Shorter than this the export draws no transition (render.py _MIN_TRANSITION_MS): a cut */
const MIN_TRANSITION_MS = 80

/** Rounds .5 to the even side, as render.py (Python's round) does for a transition's frames */
function roundEven(v: number): number {
  const r = Math.round(v)
  return Math.abs(v - Math.trunc(v)) === 0.5 && r % 2 !== 0 ? r - 1 : r
}

function nearest(list: readonly number[], t: number): number | null {
  let best: number | null = null
  for (const v of list) if (best === null || Math.abs(v - t) < Math.abs(best - t)) best = v
  return best
}

/** The time a cut moves to on the song's beats, or its own when no beat is near */
function onSong(cut: number, reelBeats: readonly number[], beat: number, songBeats: readonly number[]): number {
  const b = nearest(reelBeats, cut)
  if (b === null || Math.abs(cut - b) > beat) return cut
  const u = nearest(songBeats, b)
  if (u === null || Math.abs(u - b) > beat / 2) return cut
  return u + (cut - b)
}

/** The reel's usual time from beat to beat */
function beatLength(beats: readonly number[]): number {
  const gaps = beats.slice(1).map((b, i) => b - beats[i]).filter(g => g > 0).sort((a, b) => a - b)
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0
}

/**
 * The ms to save as a piece's source start (source_offset_ms) so the export reads from exactly that source frame,
 * with or without a transition into it. Before a transition the export also reads h whole frames before the piece,
 * from (ms / 1000 - h / fps) written to 3 decimals (render.py trim_slot); when that rounds UP past a frame's time
 * the frame is skipped and the piece shows its video a frame early (r13 on QA, 28 Dec: part 17 from 32200 ms after a
 * 4-frame half: 32.06667 written 32.067, past frame 962; parts 17-24 a frame early. From 32199 ms, exact). Half a ms
 * before the frame's time, rounded down, never rounds past it, whatever h is, and still starts on that frame.
 */
export function sourceMs(frame: number, fps: number): number {
  return Math.max(0, Math.floor(frame * 1000 / fps - 0.5))
}

export const planTimeline: PlanTimeline = (t: ReelTemplate, fps: number, beats?: number[]): Piece[] => {
  if (!(fps > 0) || !t.slots.length) return []
  const frameMs = 1000 / fps
  const toFrame = (ms: number) => Math.round(ms / frameMs)
  const reelBeats = [...t.music.beats].sort((a, b) => a - b)
  const songBeats = (beats ?? []).filter(b => Number.isFinite(b) && b >= 0).sort((a, b) => a - b)
  const beat = beatLength(reelBeats)
  const moving = beat > 0 && songBeats.length > 0
  const endFrame = toFrame(t.slots[t.slots.length - 1].end_ms)

  // Where each slot starts, in frames: the first at 0; a slot that would get no frame is left out
  const starts: { slot: number; frame: number }[] = []
  t.slots.forEach((s, i) => {
    if (i === 0) { starts.push({ slot: 0, frame: 0 }); return }
    const prev = starts[starts.length - 1].frame
    const own = toFrame(s.start_ms)
    const moved = moving ? toFrame(onSong(s.start_ms, reelBeats, beat, songBeats)) : own
    const frame = moved > prev && moved < endFrame ? moved : own
    if (frame >= endFrame) return
    // (the slot before is left with no frame of its own: this one takes its place)
    if (frame <= prev) starts[starts.length - 1].slot = i
    else starts.push({ slot: i, frame })
  })

  // ms for each cut: the frame's time rounded down, and never more past the cut before than its frames
  const cutMs: number[] = []
  let drift = 0
  for (const f of [...starts.map(s => s.frame), endFrame]) {
    const ms = Math.floor(f * frameMs + drift + 1e-6)
    drift = Math.min(0, ms - f * frameMs)
    cutMs.push(f === 0 ? 0 : ms)
  }

  return starts.map((s, i) => {
    const slot = t.slots[s.slot]
    const start_frame = s.frame, end_frame = i + 1 < starts.length ? starts[i + 1].frame : endFrame
    let transition_in = { type: 'cut', ms: 0 }
    if (i > 0 && slot.transition_in.type !== 'cut' && slot.transition_in.ms > 0) {
      // half the transition each side of the cut, in whole frames; all of it within the shorter side's length in ms,
      // as the export measures it (render.py _transition_joins cuts one that is longer down by 2 frames, and the parts
      // after it came out a frame early: r13 on QA, 28 Dec, a 10-frame transition on a 10-frame part saved as 333 ms)
      const shorter = Math.min(cutMs[i + 1] - cutMs[i], cutMs[i] - cutMs[i - 1])
      const room = Math.floor((shorter / 1000 + 1e-6) * fps / 2)
      const half = Math.min(room, Math.max(1, roundEven(slot.transition_in.ms / 2 / frameMs)))
      const ms = Math.floor(2 * half * frameMs + 1e-6)
      if (half >= 1 && ms >= MIN_TRANSITION_MS) transition_in = { type: slot.transition_in.type, ms }
    }
    return { slot: s.slot, start_frame, end_frame, start_ms: cutMs[i], end_ms: cutMs[i + 1], speed: slot.speed, transition_in }
  })
}
