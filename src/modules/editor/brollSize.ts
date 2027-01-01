import type { CropBoxLocal, SegmentLocal } from '@chai-cut/shared'
import { slotPixelAspect } from './utils'

// ── B-roll v2 task 9.4: one tap full screen ↔ half screen (NEXT_PUBLIC_BROLL_SHARED) ─────────────────────────
// An AI B-roll in the editor is a layer (shots.ts): full screen, a Vertical part with the shot's one box; half screen,
// a Split part — the shot on top, the clip's own video below from the same moment, muted (a borrowed slot,
// brollSources.ts), as the worker lays one (its lib/aiBrollPlace.ts withHalfBroll). These turn one into the other;
// pure, so the store swaps the part and its views in one step the history can undo.

type View = { x: number; y: number; w: number; h: number }
type Kf = View & { t_ms: number }
export type BrollSize = 'full' | 'half'

/** The shot's band for the top half (the worker's HALF_BAND: a 9:16 shot's middle) */
export const HALF_BAND: View = { x: 0, y: 0.25, w: 1, h: 0.5 }

/** The speaker's view for the lower half, from their full-screen view: as wide, half as tall, the head kept (the worker's halfView) */
export function halfView(v: View): View {
  const h = Math.min(1, v.h / 2)
  const y = Math.max(0, Math.min(1 - h, v.y + v.h * 0.08))
  return { x: v.x, y, w: v.w, h }
}

const isShotBox = (b: CropBoxLocal | undefined, main: string | null | undefined) =>
  !!b && !!b.source_video_id && b.source_video_id !== main && !b.image_path

/** A B-roll part's size: full (one box of another video), half (a Split: that box on top, the clip's own video below), else null */
export function sizeOf(seg: SegmentLocal, mainVideoId: string | null | undefined): BrollSize | null {
  const [b0, b1] = seg.crop_boxes
  if (!isShotBox(b0, mainVideoId) || (b0 as { graphic?: unknown }).graphic) return null
  if (seg.layout === 'vertical' && seg.crop_boxes.length === 1) return 'full'
  if (seg.layout === 'split' && seg.crop_boxes.length === 2 && !!mainVideoId && b1?.source_video_id === mainVideoId) return 'half'
  return null
}

/** The view with the same middle and the shape `a` (normalized width ÷ height), as large as fits in the picture */
export function around(v: View, a: number): View {
  let w = Math.min(1, a), h = w / a
  if (h > 1) { h = 1; w = a }
  const cx = v.x + v.w / 2, cy = v.y + v.h / 2
  const x = Math.max(0, Math.min(1 - w, cx - w / 2)), y = Math.max(0, Math.min(1 - h, cy - h / 2))
  return { x, y, w, h }
}

/** The slot's shape in the shot's own normalized units (its pixels' shape ÷ the shot's) */
const shapeIn = (layout: 'vertical' | 'split', shotAR: number) => (slotPixelAspect(layout) ?? 9 / 16) / (shotAR || 9 / 16)

const reshape = (kfs: Kf[], a: number): Kf[] => kfs.map(k => ({ t_ms: k.t_ms, ...around(k, a) }))

export interface Resized { seg: SegmentLocal; keyframes: Record<string, Kf[]>; gone: string[] }

/**
 * Full → half: the Split, the shot's views re-shaped to the top slot, the speaker's below (`speaker`: their views over the
 * part, the first at its start; `speakerAt`: the clip's own video's time at the part's start, ms)
 */
export function toHalf(seg: SegmentLocal, o: { shotAR: number; kfs: Kf[]; speaker: Kf[]; speakerAt: number; mainVideoId: string; boxId: string }): Resized {
  const b0 = seg.crop_boxes[0]
  const top = reshape(o.kfs.length ? o.kfs : [{ t_ms: seg.start_ms, x: 0, y: 0, w: 1, h: 1 }], shapeIn('split', o.shotAR))
  const below = (o.speaker.length ? o.speaker : [{ t_ms: seg.start_ms, x: 0, y: 0, w: 1, h: 1 }]).map(k => ({ t_ms: k.t_ms, ...halfView(k) }))
  const b1 = {
    id: o.boxId, slot_index: 1, source_video_id: o.mainVideoId, source_offset_ms: Math.max(0, Math.round(o.speakerAt)),
    image_path: null, image_motion: null, volume: 1, muted: true, keyframes: below,
  } as unknown as CropBoxLocal
  return {
    seg: { ...seg, layout: 'split', crop_boxes: [{ ...b0, keyframes: top } as CropBoxLocal, b1] },
    keyframes: { [b0.id]: top, [o.boxId]: below },
    gone: [],
  }
}

/** Half → full: the speaker's box goes, the shot fills the screen (`fullVideo`: the 9:16 video a half cut to 9:8 keeps) */
export function toFull(seg: SegmentLocal, o: { shotAR: number; kfs: Kf[]; fullVideo?: string }): Resized {
  const b0 = seg.crop_boxes[0]
  const kfs = o.fullVideo
    ? [{ t_ms: o.kfs[0]?.t_ms ?? seg.start_ms, x: 0, y: 0, w: 1, h: 1 }]
    : reshape(o.kfs.length ? o.kfs : [{ t_ms: seg.start_ms, ...HALF_BAND }], shapeIn('vertical', o.shotAR))
  return {
    seg: { ...seg, layout: 'vertical', crop_boxes: [{ ...b0, ...(o.fullVideo ? { source_video_id: o.fullVideo } : {}), keyframes: kfs } as CropBoxLocal] },
    keyframes: { [b0.id]: kfs },
    gone: seg.crop_boxes.slice(1).map(b => b.id),
  }
}
