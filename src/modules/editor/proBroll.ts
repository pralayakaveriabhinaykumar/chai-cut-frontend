// B-roll in Simple Pro mode (spec 008 stage 5). A Pro edit's B-roll shots are layers over the speaker's row
// (shots.ts isShot): taking one out shows the speaker there again — under B-roll the base video is the speaker,
// unlike under a split-screen graphic (proSimple sceneShape). One clip cut into touching parts is one B-roll.

type Box = { id: string; source_video_id: string | null; source_offset_ms?: number | null; graphic?: unknown }
type Shot = { id: string; start_ms: number; end_ms: number; crop_boxes: Box[] }

/** One B-roll as the creator sees it: its parts (ids), where it plays, which clip */
export type BrollItem = { n: number; ids: string[]; start_ms: number; end_ms: number; videoId: string
  parts: { id: string; start_ms: number; end_ms: number }[] }

/** The B-roll shots in time order — graphics' parts left out, touching parts of the same clip joined */
export function brollItems(shots: Shot[]): BrollItem[] {
  const parts = shots
    .filter(s => s.end_ms > s.start_ms && s.crop_boxes[0]?.source_video_id && !s.crop_boxes.some(b => b.graphic))
    .sort((a, b) => a.start_ms - b.start_ms)
  const out: BrollItem[] = []
  for (const s of parts) {
    const videoId = s.crop_boxes[0].source_video_id!
    const last = out[out.length - 1]
    const part = { id: s.id, start_ms: s.start_ms, end_ms: s.end_ms }
    if (last && last.videoId === videoId && Math.abs(last.end_ms - s.start_ms) <= 1) { last.ids.push(s.id); last.parts.push(part); last.end_ms = s.end_ms }
    else out.push({ n: out.length + 1, ids: [s.id], start_ms: s.start_ms, end_ms: s.end_ms, videoId, parts: [part] })
  }
  return out
}

/** The B-roll showing at `ms` */
export function brollAt(items: BrollItem[], ms: number): BrollItem | null {
  return items.find(i => ms >= i.start_ms && ms < i.end_ms) ?? null
}

/** How long the B-roll runs with a new clip of `clipMs`: as long as it was, or shorter when the clip is (unknown: as was) */
export function swapLength(shotMs: number, clipMs: number | null | undefined): number {
  return clipMs && clipMs > 0 ? Math.min(shotMs, clipMs) : shotMs
}

/** Each part with the new clip: where in the clip it plays from (on through the parts) and its new end — null when
 *  the clip has ended before the part starts (the part goes) */
export function partsAfterSwap(item: BrollItem, lengthMs: number): { id: string; offset_ms: number; end_ms: number | null }[] {
  const end = item.start_ms + lengthMs
  return item.parts.map(p => ({ id: p.id, offset_ms: p.start_ms - item.start_ms, end_ms: p.start_ms >= end ? null : Math.min(p.end_ms, end) }))
}
