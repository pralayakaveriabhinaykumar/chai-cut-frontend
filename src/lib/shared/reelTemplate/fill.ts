/** "Use template" from end to end: the template + the user's video(s) -> a normal clip (what saveClip takes) */
import { joinClip, type JoinedClip } from './apply'
import { pickMoments, pickTalking } from './moments'
import type { ReelTemplate } from './template'
import { placeTexts } from './texts'
import { planTimeline, sourceMs } from './timeline'
import type { Moment, Piece, SourceVideo } from './types'

export interface FillInput {
  template: ReelTemplate
  videos: readonly SourceVideo[]
  /** the export's frame rate: the clip's own video's */
  fps: number
  /** a song of ours: its beats in ms from the song's start, and where in it the clip starts */
  music?: { storage_path: string; offset_ms?: number; beats?: readonly number[] }
  ownSound?: boolean
  newId: () => string
}
/** video_id: the video the clip must be made on, over its whole length */
export type FilledClip = JoinedClip & { video_id: string }

/**
 * Moments on whole frames, their times written the way the export reads them right (timeline.ts sourceMs). Talking is counted in frames from its first piece, so no frame is lost or shown twice at a cut.
 * Other moments start on their next whole frame, moved where needed so that no two share a frame and none runs past the end.
 */
export function onFrames(moments: readonly Moment[], pieces: readonly Piece[], videos: readonly SourceVideo[], fps: number, talking: boolean): Moment[] {
  const time = (f: number) => sourceMs(f, fps)
  const at = moments.map(m => Math.max(0, Math.ceil(m.source_ms * fps / 1000 - 1e-6)))
  if (talking) return moments.map((m, i) => ({ ...m, source_ms: time(Math.floor(moments[0].source_ms * fps / 1000 + 1e-6) + pieces[i].start_frame - pieces[0].start_frame) }))
  const takes = (i: number) => Math.ceil((pieces[i].end_frame - pieces[i].start_frame) * pieces[i].speed - 1e-6)
  for (const v of videos) {
    const mine = moments.map((_, i) => i).filter(i => moments[i].video_id === v.id).sort((a, b) => moments[a].source_ms - moments[b].source_ms)
    let from = 0
    for (const i of mine) { at[i] = Math.max(at[i], from); from = at[i] + takes(i) }
    let to = Math.floor(v.duration_ms * fps / 1000 + 1e-6)
    for (const i of mine.reverse()) { at[i] = Math.max(0, Math.min(at[i], to - takes(i))); to = at[i] }
  }
  return moments.map((m, i) => ({ ...m, source_ms: time(at[i]) }))
}

const usualGap = (beats: readonly number[]) => beats.slice(1).map((b, i) => b - beats[i]).sort((a, b) => a - b)[Math.floor((beats.length - 1) / 2)] ?? 0
/** A song read at half the reel's tempo also has a beat between each two (half and double count as the same: tempo.ts) */
function atReelTempo(song: readonly number[], reel: readonly number[]): number[] {
  const half = usualGap(reel) > 0 && usualGap(song) > 1.5 * usualGap(reel)
  return half ? song.flatMap((b, i) => i + 1 < song.length ? [b, Math.round((b + song[i + 1]) / 2)] : [b]) : [...song]
}

/** null = nothing could be filled (no video, or one shorter than the first piece) */
export function fillTemplate({ template, videos, fps, music, ownSound, newId }: FillInput): FilledClip | null {
  const beats = music?.beats && atReelTempo(music.beats, template.music.beats).map(b => b - (music.offset_ms ?? 0)).filter(b => b >= 0)
  const all = planTimeline(template, fps, beats)
  const talking = template.kind === 'talking'
  const moments = onFrames((talking ? pickTalking : pickMoments)(all, videos), all, videos, fps, talking)
  if (!moments.length) return null
  // Talking plays one video through, with its sound: that one is the clip's own
  const own = talking ? moments[0].video_id : videos[0].id
  const pieces = all.slice(0, moments.length)
  const clip = joinClip({
    template, pieces, moments, videos: [...videos].sort((a, b) => Number(b.id === own) - Number(a.id === own)),
    texts: busy => placeTexts(template, pieces, newId, busy), music, ownSound, newId,
  })
  return clip && { ...clip, video_id: own }
}
