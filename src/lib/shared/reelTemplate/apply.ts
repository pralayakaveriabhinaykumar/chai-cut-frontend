/**
 * Joins the parts of "Use template" (types.ts) into what saveClip takes: a normal clip of the user's own video(s).
 * The clip must be made over its whole first video (start 0), with no brand kit.
 */
import type { AudioTrack, CaptionStyle, LayoutType, SegmentLocal, TextOverlay, Transition } from '../types'
import { LAYOUT_SLOT_COUNT } from '../types'
import { CAPTION_TEMPLATES, applyTemplate } from '../../../modules/captions/templates'
import { insidePicture } from '../../../modules/editor/pictureBox'
import { defaultCropForSlot } from '../../../modules/editor/utils'
import { editorFont } from './fonts'
import type { ReelLayout } from './names'
import type { CropPoint, ReelTemplate } from './template'
import type { Busy, CheckNote, Moment, Piece, SourceVideo } from './types'

type Texts = Omit<TextOverlay, 'clip_id'>[]
type View = { x: number; y: number; w: number; h: number }
export interface JoinInput {
  template: ReelTemplate
  pieces: readonly Piece[]
  /** one per piece, in order; fewer = the last pieces are left out */
  moments: readonly Moment[]
  /** the first one is the clip's own video */
  videos: readonly SourceVideo[]
  /** ready, or made here once it is known where the face and the captions are */
  texts: Texts | ((busy: readonly Busy[]) => Texts)
  music?: { storage_path: string; offset_ms?: number }
  /** the videos' own sound; left out = on for talking, off for a music reel */
  ownSound?: boolean
  newId: () => string
}
export interface JoinedClip {
  save: {
    segments: SegmentLocal[]
    transitions: Omit<Transition, 'clip_id'>[]
    textOverlays: Omit<TextOverlay, 'clip_id'>[]
    audioTracks: Omit<AudioTrack, 'clip_id'>[]
    overlays: []
    filters: { brightness: number; contrast: number; saturation: number }
    captionStyle: Partial<CaptionStyle>
    originalSound: { volume: number; muted: boolean }
    brand: null
  }
  notes: CheckNote[]
}

const LAYOUT: Record<ReelLayout, LayoutType> = { full: 'vertical', split: 'split', three: 'trio', framed: 'horizontal' }
const CAPTION_Y = { top: 0.2, middle: 0.5, bottom: 0.78 }
/** Half the height the captions take (two lines), and the lowest place that stays clear of the apps' buttons */
const CAPTION_HALF = 0.05, CAPTION_LOWEST = 0.78
/** Kept free round a face: the head moves while the piece plays */
const FACE_ROOM = 0.02
/** Below this the reading may be wrong, and the editor says "check this" */
const SURE = 0.5
/** Talking (user, 28 Dec 2026: "go with A"): the speech runs on, so a cut shows as a step closer or back */
const CLOSER: View = { x: 0.125, y: 0.06, w: 0.75, h: 0.75 }
const STILL: CropPoint[] = [{ t: 0, x: 0, y: 0, w: 1, h: 1 }]
const within = (c: View, v: View): View => ({ x: v.x + c.x * v.w, y: v.y + c.y * v.h, w: c.w * v.w, h: c.h * v.h })
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]

/** The main face while the piece plays (the middle value of each side), or null */
function faceIn(v: SourceVideo, from: number, to: number): View | null {
  const f = v.faces.filter(f => f.t_ms >= from && f.t_ms <= to)
  return f.length ? { x: middle(f.map(p => p.x)), y: middle(f.map(p => p.y)), w: middle(f.map(p => p.w)), h: middle(f.map(p => p.h)) } : null
}

/** Moves a view as little as needed to hold the face (its middle, when the face is bigger), inside `within` */
function holding(view: View, face: View | null, within: View): View {
  if (!face) return view
  const side = (at: number, size: number, f: number, fSize: number, lo: number, room: number) => {
    const to = fSize > size ? f + (fSize - size) / 2 : Math.min(f, Math.max(f + fSize - size, at))
    return Math.max(lo, Math.min(lo + room - size, to))
  }
  return { ...view, x: side(view.x, view.w, face.x, face.w, within.x, within.w), y: side(view.y, view.h, face.y, face.h, within.y, within.h) }
}

/** Which pieces of a talking clip are shown closer: on the same layout, whichever view differs more from the one before the cut */
function closerOnes(t: ReelTemplate, pieces: readonly Piece[]): boolean[] {
  let layout = '', last = 1
  return pieces.map(p => {
    const { layout: now, crop } = t.slots[p.slot], first = crop[0]?.w ?? 1
    const step = (size: number) => Math.abs(Math.log(first * size / last))
    const closer = t.kind === 'talking' && now === layout && step(CLOSER.w) > step(1) + 1e-9
    layout = now; last = (crop[crop.length - 1]?.w ?? 1) * (closer ? CLOSER.w : 1)
    return closer
  })
}

function partOf(p: Piece, i: number, m: Moment, closer: boolean, input: JoinInput): SegmentLocal {
  const slot = input.template.slots[p.slot], own = input.videos[0].id, layout = LAYOUT[slot.layout]
  const v = input.videos.find(v => v.id === m.video_id)
  if (!v) throw new Error('A moment names a video that was not given')
  const picture = v.picture_box ?? { x: 0, y: 0, w: 1, h: 1 }
  const face = faceIn(v, m.source_ms, m.source_ms + (p.end_ms - p.start_ms) * p.speed)
  const crop_boxes = Array.from({ length: LAYOUT_SLOT_COUNT[layout] }, (_, b) => {
    // Only the first box follows the face; the others keep the editor's own starting views
    const on = b === 0 ? face : null
    const base = insidePicture(defaultCropForSlot(layout, b, v.width / v.height), picture)
    const wide = on ? holding({ ...base, x: on.x + on.w / 2 - base.w / 2 }, on, picture) : base
    const seen = b === 0 && closer ? holding(within(CLOSER, wide), on, wide) : wide
    const crop = b === 0 && slot.crop.length ? slot.crop : STILL
    return {
      id: input.newId(), slot_index: b, source_video_id: v.id === own ? null : v.id, source_offset_ms: m.source_ms,
      keyframes: crop.map(c => ({
        t_ms: Math.round(p.start_ms + c.t * (p.end_ms - p.start_ms)),
        ...holding(within(c, seen), on, seen),
      })),
    }
  })
  return { id: input.newId(), start_ms: p.start_ms, end_ms: p.end_ms, layout, sort_order: i, frame: null, speed: p.speed, crop_boxes }
}

/** Where on the clip's frame the main face is while each piece plays (the first box of its layout) */
function facesOn(segments: readonly SegmentLocal[], pieces: readonly Piece[], moments: readonly Moment[], videos: readonly SourceVideo[]): Busy[] {
  return segments.flatMap((s, i): Busy[] => {
    const v = videos.find(v => v.id === moments[i].video_id)!
    const face = faceIn(v, moments[i].source_ms, moments[i].source_ms + (s.end_ms - s.start_ms) * pieces[i].speed)
    if (!face) return []
    return s.crop_boxes[0].keyframes.map((k, n, all): Busy => {
      const tall = s.layout === 'horizontal' ? Math.min(1, (k.h * v.height * 1080) / (k.w * v.width * 1920)) : 1 / s.crop_boxes.length
      const top = s.layout === 'horizontal' ? (1 - tall) / 2 : 0
      return {
        what: 'face', start_ms: n ? Math.round((all[n - 1].t_ms + k.t_ms) / 2) : s.start_ms, end_ms: n + 1 < all.length ? Math.round((k.t_ms + all[n + 1].t_ms) / 2) : s.end_ms,
        box: [(face.x - k.x) / k.w, top + (face.y - k.y) / k.h * tall, face.w / k.w, face.h / k.h * tall],
      }
    })
  })
}

/** The reel's place for the captions, or just under the lowest face they would lie on: one place for the whole clip */
function captionY(t: ReelTemplate, faces: readonly Busy[]): number {
  let y = CAPTION_Y[t.captions.position]
  for (const { box: [, top, , h] } of [...faces].sort((a, b) => a.box[1] + a.box[3] - b.box[1] - b.box[3]))
    if (top < y + CAPTION_HALF && y - CAPTION_HALF < top + h + FACE_ROOM) y = Math.min(CAPTION_LOWEST, top + h + FACE_ROOM + CAPTION_HALF)
  return Math.round(y * 1e4) / 1e4
}

function captionsOf(t: ReelTemplate, y: number): Partial<CaptionStyle> {
  const style = t.captions.styles.map(id => CAPTION_TEMPLATES[id]).find(Boolean)
  return { ...(style ? applyTemplate(style) : {}), font: null, position: t.captions.position, position_y: y, enabled: t.captions.on }
}

function notesOf(t: ReelTemplate, pieces: readonly Piece[], end: number): CheckNote[] {
  const notes: CheckNote[] = []
  const unsure = (kind: CheckNote['kind'], at_ms: number, index: number, score: number) => { if (score < SURE) notes.push({ kind, at_ms, index, score }) }
  if (t.look.brightness || t.look.contrast || t.look.saturation) unsure('look', 0, 0, t.look.score)
  if (t.captions.on) unsure('captions', 0, 0, t.captions.score)
  pieces.forEach((p, i) => unsure(i && p.transition_in.type !== 'cut' ? 'transition' : 'layout', p.start_ms, i, t.slots[p.slot].score))
  t.texts.forEach((x, i) => { if (x.start_ms < end) unsure('text', x.start_ms, i, x.score) })
  return notes.sort((a, b) => a.at_ms - b.at_ms)
}

/** null = not one piece could be filled */
export function joinClip(input: JoinInput): JoinedClip | null {
  const { template: t, newId } = input
  const talking = t.kind === 'talking'
  const pieces = input.pieces.slice(0, input.moments.length).map(p => talking ? { ...p, speed: 1, transition_in: { type: 'cut', ms: 0 } } : p)
  if (!pieces.length || !input.videos.length) return null
  const closer = closerOnes(t, pieces)
  const segments = pieces.map((p, i) => partOf(p, i, input.moments[i], closer[i], input))
  const end = pieces[pieces.length - 1].end_ms
  const faces = facesOn(segments, pieces, input.moments, input.videos), y = captionY(t, faces)
  const busy: Busy[] = t.captions.on ? [...faces, { what: 'captions', start_ms: 0, end_ms: end, box: [0, y - CAPTION_HALF, 1, 2 * CAPTION_HALF] }] : faces
  const length = (p: Piece) => p.end_ms - p.start_ms
  const transitions = pieces.flatMap((p, i) => i && p.transition_in.type !== 'cut' && p.transition_in.ms > 0
    ? [{ id: newId(), after_segment_id: segments[i - 1].id, type: p.transition_in.type as Transition['type'], duration_ms: Math.min(p.transition_in.ms, length(p), length(pieces[i - 1])) }] : [])
  const slider = (v: number) => Math.round(100 + v * 100)
  return {
    save: {
      segments, transitions, textOverlays: (typeof input.texts === 'function' ? input.texts(busy) : input.texts).map(x => x.font ? { ...x, ...editorFont(x.font) } : x), overlays: [],
      audioTracks: input.music ? [{ id: newId(), storage_path: input.music.storage_path, start_ms: 0, end_ms: end, offset_ms: input.music.offset_ms ?? 0, volume: 1, duck_under_speech: talking }] : [],
      filters: { brightness: slider(t.look.brightness), contrast: slider(t.look.contrast), saturation: slider(t.look.saturation) },
      captionStyle: captionsOf(t, y),
      originalSound: { volume: 1, muted: !(input.ownSound ?? talking) },
      brand: null,
    },
    notes: notesOf(t, pieces, end),
  }
}
