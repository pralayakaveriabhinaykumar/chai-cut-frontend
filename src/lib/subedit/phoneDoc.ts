// Copy of mobileR src/editor/doc.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import { randomUUID } from 'node:crypto'

type Shape = '9:16' | '1:1' | '4:5' | '16:9' | 'original'

/**
 * A clip's whole edit, as one document. The live preview and the export both read exactly this,
 * so what you see is what you get. Modelled on the website's clip data (lib/shared/types.ts:
 * segments, crop boxes with keyframes, caption style, text overlays, audio tracks, transitions),
 * kept in one JSON file per clip on the iPhone and backed up to the server.
 *
 * Times are milliseconds. Positions are fractions of the frame (0–1), so they hold at any size.
 */

export const DOC_VERSION = 1

export type FrameLayout =
  | 'none' | 'title' | 'blur_fill' | 'video_media' | 'media_text_video' | 'screen_face' | 'three' | 'big_two_small'

export interface Box { x: number; y: number; w: number; h: number }
export interface Keyframe extends Box { tMs: number }

/** A stretch of the source video, played one after another on the timeline */
export interface Part {
  id: string
  srcStartMs: number
  srcEndMs: number
  /** 0.25–4 (1 = as filmed) */
  speed: number
  /** Keep the voice's pitch when faster or slower (the website's `pitch` off) */
  keepPitch: boolean
  volume: number
  muted: boolean
  reverse: boolean
  /** What part of the source frame fills the clip's shape (fractions of the source frame). Null = centred fill. */
  crop: Box | null
  /** Moving reframe: the crop at points in the part (part-relative ms). Empty = still. */
  keyframes: Keyframe[]
  rotate: 0 | 90 | 180 | 270
  flip: boolean
  /** A still frame held this long at the part's start (Freeze) */
  freezeMs: number
  /** Old Sub-edit layouts (before 2026-12-01 v2): joined back into whole parts when the clip opens */
  view?: PartView | null
}

export type ViewLayout = 'vertical' | 'split' | 'trio' | 'wide'

/** One box of a layout: where it sits on the clip and its crop of the source, moving */
export interface ViewSlot {
  /** Fractions of the clip's canvas */
  rect: Box
  /** Crops at points in time (source ms on the reframe layer), eased linearly between */
  keys: Keyframe[]
  /** Who it shows (Sub-edit's person number), for the editor */
  person?: number | null
}

export interface PartView {
  layout: ViewLayout
  /** Behind the boxes: a blurred copy of the shot (wide) or black */
  fill: 'blur' | 'black'
  slots: ViewSlot[]
}

/**
 * Sub-edit's framing, on a layer of its own: stretches of the source video, each with its layout and
 * moving crops (keyed in source ms). The clip's parts are never cut for it: whatever the parts do
 * (trim, speed, order), each frame shows the layout for the moment of video it plays.
 */
export interface Reframe {
  /** `hand`: the framing of this stretch was changed by hand in Frame view (Sub-edit asks before replacing it) */
  sections: { srcStartMs: number; srcEndMs: number; view: PartView; hand?: boolean }[]
}

export type TransitionKind = 'none' | 'fade' | 'fadeblack' | 'fadewhite' | 'slide' | 'slideup' | 'zoomin' | 'zoomout' | 'wipe' | 'spin' | 'glitch' | 'flash'
export interface Transition { kind: TransitionKind; durationMs: number }

export type TextAnimation = 'none' | 'fade' | 'pop' | 'slide' | 'zoom' | 'typewriter'
export type TextStylePreset = 'bold' | 'outline' | 'box' | 'pop_shadow' | 'glow' | 'editorial'

export interface TextItem {
  id: string
  text: string
  startMs: number
  endMs: number
  /** Centre of the text, fractions of the frame */
  x: number
  y: number
  /** Font size as a fraction of the frame's width (0.06 ≈ 64 px at 1080) */
  size: number
  font: string
  color: string
  preset: TextStylePreset
  /** Box colour for 'box', shadow/glow colour for 'pop_shadow' / 'glow' */
  accent: string
  rotation: number
  animation: TextAnimation
  hidden?: boolean
}

export type CaptionScript = 'te' | 'hi' | 'roman'
export interface CaptionLine { id: string; text: string; startMs: number | null }
export interface CaptionStyle {
  /** One of Shortcut's caption looks (website caption_templates.json ids) */
  template: string
  wordsPerLine: number
  position: 'top' | 'middle' | 'bottom'
  color: string
  highlight: string
  uppercase: boolean
}

export interface MusicTrack {
  id: string
  /** The song file on this iPhone (copied into the app) */
  localUri: string
  name: string
  /** Where in the song playback starts */
  songStartMs: number
  /** Where on the clip it starts */
  atMs: number
  /** How long it plays (clipped to the clip) */
  lengthMs: number
  songLengthMs: number
  volume: number
  fadeIn: boolean
  fadeOut: boolean
  /** Lower the music while someone talks */
  duck: boolean
  /** A voice recorded in the app (Record voice) */
  voice?: boolean
}

export interface MediaOverlay {
  id: string
  kind: 'photo' | 'video'
  localUri: string
  /** On top of the clip (true) or its own full-screen part in between (false) */
  onTop: boolean
  startMs: number
  endMs: number
  box: Box
  /** For "in between": the part it plays after */
  afterPartId?: string
  volume: number
}

export interface Adjust { brightness: number; contrast: number; saturation: number; warmth: number; highlights: number; shadows: number; vignette: number; grain: number; sharpen: number; fade: number }
export interface Filter { preset: string; strength: number; adjust: Adjust }

export interface TemplateItem {
  id: string
  /** One of the website's 22 template kinds (src/editor/templates.ts) */
  kind: string
  variant: string
  fields: Record<string, string>
  /** Changed colours ("kit" = the brand kit's) */
  colors?: { main?: string; accent?: string }
  startMs: number
  endMs: number
  x: number
  y: number
}

export interface Subjects {
  /** People Sub-edit found (their number in its reading) with the names given to them */
  people: { id: string; name: string; box: Box; atSrcMs: number; person?: number }[]
  /** When Sub-edit last framed the clip */
  trackedAt: string | null
  /** Sub-edit's choices, so it can be run again the same way */
  options?: { follow: 'people' | 'talking'; exclude: number[]; merge: [number, number][]; only: number | null; include: number[]; style?: 'auto' | 'film' | 'podcast'; shots?: Record<string, number | 'wide'>; cutaways?: { atMs: number; p: number; x: number; y: number }[]; cutawayMs?: number; autoCutaways?: boolean; skipCutaways?: number[] }
}

export interface ClipDoc {
  v: typeof DOC_VERSION
  shape: Shape
  source: { videoId: string; width: number; height: number; durationMs: number }
  parts: Part[]
  /** Transitions between parts, keyed by the id of the part before the cut */
  transitions: Record<string, Transition>
  frame: { layout: FrameLayout; blur: number; title: string; band: string }
  texts: TextItem[]
  captions: { on: boolean; script: CaptionScript; style: CaptionStyle; lines: CaptionLine[] }
  music: MusicTrack[]
  media: MediaOverlay[]
  templates: TemplateItem[]
  filter: Filter
  /** The video's own sound, 0–1 */
  originalVolume: number
  brandKitId: string | null
  subjects: Subjects
  /** Sub-edit's layer (null: off) */
  reframe?: Reframe | null
}

export const NO_ADJUST: Adjust = { brightness: 0, contrast: 0, saturation: 0, warmth: 0, highlights: 0, shadows: 0, vignette: 0, grain: 0, sharpen: 0, fade: 0 }

export function newPart(srcStartMs: number, srcEndMs: number): Part {
  return { id: randomUUID(), srcStartMs, srcEndMs, speed: 1, keepPitch: true, volume: 1, muted: false, reverse: false, crop: null, keyframes: [], rotate: 0, flip: false, freezeMs: 0 }
}

/** A fresh document for a clip made on the clip board: one part, nothing added yet */
export function newDoc(input: { videoId: string; width: number; height: number; durationMs: number; startMs: number; endMs: number; shape: Shape }): ClipDoc {
  return {
    v: DOC_VERSION,
    shape: input.shape,
    source: { videoId: input.videoId, width: input.width, height: input.height, durationMs: input.durationMs },
    parts: [newPart(input.startMs, input.endMs)],
    transitions: {},
    // No frame: the video fills the shape, centred (Crop & reframe moves it; Frames changes it)
    frame: { layout: 'none', blur: 60, title: '', band: '#000000' },
    texts: [],
    captions: { on: true, script: 'roman', style: { template: 'tpl:beast', wordsPerLine: 2, position: 'bottom', color: '#FFFFFF', highlight: '#FFE600', uppercase: true }, lines: [] },
    music: [],
    media: [],
    templates: [],
    filter: { preset: 'original', strength: 80, adjust: { ...NO_ADJUST } },
    originalVolume: 1,
    brandKitId: null,
    subjects: { people: [], trackedAt: null },
  }
}

// ── Timing helpers ────────────────────────────────────────────────────────────

/** How long a part plays on the timeline */
export const partLength = (p: Part) => p.freezeMs + (p.srcEndMs - p.srcStartMs) / p.speed

/** The clip's length: its parts, minus the overlap of each transition */
export function docLength(doc: ClipDoc): number {
  let total = 0
  doc.parts.forEach((p, i) => {
    total += partLength(p)
    const t = doc.transitions[p.id]
    if (t && t.kind !== 'none' && i < doc.parts.length - 1) total -= t.durationMs
  })
  return Math.max(0, total)
}

/** Where each part starts on the timeline */
export function partStarts(doc: ClipDoc): number[] {
  const starts: number[] = []
  let at = 0
  doc.parts.forEach((p, i) => {
    starts.push(at)
    at += partLength(p)
    const t = doc.transitions[p.id]
    if (t && t.kind !== 'none' && i < doc.parts.length - 1) at -= t.durationMs
  })
  return starts
}

/** The part under a timeline time, and how far into it */
export function partAt(doc: ClipDoc, ms: number): { index: number; offsetMs: number } {
  const starts = partStarts(doc)
  for (let i = doc.parts.length - 1; i >= 0; i--) if (ms >= starts[i]) return { index: i, offsetMs: ms - starts[i] }
  return { index: 0, offsetMs: 0 }
}

/** The output size for a shape, at a given height for vertical (1080 wide for 9:16 at 1080p) */
export function outputSize(doc: ClipDoc, quality: 720 | 1080 | 2160): { width: number; height: number } {
  const ratio: Record<string, number> = { '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9 }
  const r = doc.shape === 'original' ? doc.source.width / doc.source.height : ratio[doc.shape]
  const shortSide = quality
  const even = (n: number) => Math.round(n / 2) * 2
  return r >= 1 ? { width: even(shortSide * r), height: shortSide } : { width: shortSide, height: even(shortSide / r) }
}

/** The aspect ratio (width / height) of the clip's canvas */
export function canvasRatio(doc: ClipDoc): number {
  const { width, height } = outputSize(doc, 1080)
  return width / height
}

/** Where the source video is at a timeline time (for the stand-in preview and frame pictures) */
export function sourceAt(doc: ClipDoc, ms: number): { index: number; srcMs: number; frozen: boolean } {
  const { index, offsetMs } = partAt(doc, ms)
  const p = doc.parts[index]
  if (!p) return { index: 0, srcMs: 0, frozen: false }
  if (offsetMs < p.freezeMs) return { index, srcMs: p.srcStartMs, frozen: true }
  return { index, srcMs: Math.min(p.srcEndMs, p.srcStartMs + (offsetMs - p.freezeMs) * p.speed), frozen: false }
}

/** The timeline time of a source time inside a part */
export function timelineAt(doc: ClipDoc, index: number, srcMs: number): number {
  const p = doc.parts[index]
  if (!p) return 0
  return partStarts(doc)[index] + p.freezeMs + (Math.max(p.srcStartMs, Math.min(p.srcEndMs, srcMs)) - p.srcStartMs) / p.speed
}

export interface CaptionChunk { words: string[]; startMs: number; endMs: number }

/** Typed caption lines, each shown from its time until the next, in chunks of words (same as the engine) */
export function captionChunks(doc: ClipDoc): CaptionChunk[] {
  const c = doc.captions
  const total = docLength(doc)
  const timed = c.lines.filter((l) => l.startMs != null && l.text.trim()).sort((a, b) => a.startMs! - b.startMs!)
  const out: CaptionChunk[] = []
  timed.forEach((line, i) => {
    const start = line.startMs!
    const words = line.text.split(/\s+/).filter(Boolean)
    const natural = Math.max(1200, words.length * 420)
    const end = Math.min(i + 1 < timed.length ? timed[i + 1].startMs! : start + natural, total)
    if (end <= start || !words.length) return
    const per = Math.max(1, c.style.wordsPerLine)
    const groups: string[][] = []
    for (let k = 0; k < words.length; k += per) groups.push(words.slice(k, k + per))
    const span = (end - start) / groups.length
    groups.forEach((ws, g) => out.push({ words: ws, startMs: start + g * span, endMs: start + (g + 1) * span }))
  })
  return out
}

/** The clip's shape as a crop of the source (fractions), centred: what an untouched part shows */
export function centreCrop(doc: ClipDoc): Box {
  const sa = doc.source.width / Math.max(1, doc.source.height)
  const r = canvasRatio(doc)
  if (Math.abs(sa - r) < 0.01) return { x: 0, y: 0, w: 1, h: 1 }
  return sa > r ? { x: (1 - r / sa) / 2, y: 0, w: r / sa, h: 1 } : { x: 0, y: (1 - sa / r) / 2, w: 1, h: sa / r }
}

/** The crop at a moment in a part: its keyframes eased (as the engine does), its still crop, or centred */
export function cropAt(doc: ClipDoc, p: Part, partMs: number): Box {
  let box: Box | null = p.crop
  if (p.keyframes.length) {
    const ks = [...p.keyframes].sort((a, b) => a.tMs - b.tMs)
    if (partMs <= ks[0].tMs) box = ks[0]
    else if (partMs >= ks[ks.length - 1].tMs) box = ks[ks.length - 1]
    else {
      const i = ks.findIndex((k) => k.tMs > partMs)
      const a = ks[i - 1], b = ks[i]
      let f = (partMs - a.tMs) / Math.max(1, b.tMs - a.tMs)
      f = f * f * (3 - 2 * f)
      box = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, w: a.w + (b.w - a.w) * f, h: a.h + (b.h - a.h) * f }
    }
  }
  if (!box) return centreCrop(doc)
  // Keep the clip's shape whatever was stored
  const sa = doc.source.width / Math.max(1, doc.source.height)
  const want = canvasRatio(doc)
  const have = (box.w * sa) / box.h
  if (have > want) { const w = (box.h * want) / sa; return { ...box, x: box.x + (box.w - w) / 2, w } }
  const h = (box.w * sa) / want
  return { ...box, y: box.y + (box.h - h) / 2, h }
}

/** The crop size for a zoom (1 = as big as fits), keeping the clip's shape */
export function cropForZoom(doc: ClipDoc, zoom: number, centre: { x: number; y: number }): Box {
  const full = centreCrop(doc)
  const w = full.w / zoom, h = full.h / zoom
  return { x: Math.max(0, Math.min(1 - w, centre.x - w / 2)), y: Math.max(0, Math.min(1 - h, centre.y - h / 2)), w, h }
}
