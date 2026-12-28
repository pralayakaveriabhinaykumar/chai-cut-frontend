/**
 * The template read from a reel, and its checker: the same text as the worker's lib/reelTemplate.ts (between the two
 * repos nothing can be imported). use-template keeps both the same: change the worker's first, then copy.
 */
import { REEL_CAPTION_STYLES, REEL_FONTS, REEL_LAYOUTS, REEL_TEXT_ANIMATIONS, REEL_TRANSITIONS, type ReelLayout } from './names'

export const TEMPLATE_VERSION = 1
export const PLACEHOLDER = 'Your text'
const DEFAULT_FONT = 'Montserrat-Bold'
const DEFAULT_STYLE = 'tpl:clean'

/** Fractions of the frame: left, top, width, height */
export type Box = [number, number, number, number]
/** t: 0 = the slot's start, 1 = its end */
export interface CropPoint { t: number; x: number; y: number; w: number; h: number }
export interface TemplateSlot { start_ms: number; end_ms: number; layout: ReelLayout; crop: CropPoint[]; speed: number; transition_in: { type: string; ms: number }; score: number }
export interface TemplateText { start_ms: number; end_ms: number; box: Box; size: number; color: string; font: string; animation: string; placeholder: string; score: number }
export interface ReelTemplate {
  v: number; duration_ms: number; aspect: string; fps: number; kind: 'talking' | 'montage'
  slots: TemplateSlot[]
  texts: TemplateText[]
  captions: { on: boolean; styles: string[]; position: 'top' | 'middle' | 'bottom'; score: number }
  music: { tempo: number; beats: number[]; downbeats: number[]; score: number }
  look: { brightness: number; contrast: number; saturation: number; score: number }
}

const num = (v: unknown, lo: number, hi: number, or = lo) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or
const ms = (v: unknown, hi: number) => Math.round(num(v, 0, hi))
const score = (v: unknown) => Math.round(num(v, 0, 1) * 100) / 100
const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const oneOf = <T extends string>(v: unknown, list: readonly T[], or: T): T => list.includes(v as T) ? v as T : or
const colour = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : '#FFFFFF'
const list = (v: unknown): any[] => Array.isArray(v) ? v : []
function box(v: unknown): Box {
  const b = list(v), x = num(b[0], 0, 1), y = num(b[1], 0, 1)
  return [r4(x), r4(y), r4(num(b[2], 0, 1 - x)), r4(num(b[3], 0, 1 - y))]
}
const crop = (v: unknown): CropPoint[] => list(v).map(p => {
  const [x, y, w, h] = box([p?.x, p?.y, p?.w, p?.h])
  return { t: r4(num(p?.t, 0, 1)), x, y, w, h }
}).filter(p => p.w > 0 && p.h > 0).sort((a, b) => a.t - b.t)
const times = (v: unknown, end: number) => [...new Set(list(v).filter(n => typeof n === 'number' && n >= 0 && n <= end).map(Math.round))].sort((a, b) => a - b)

/** A template as it may be used: every value in range, every name ours. null = not a template we can read */
export function cleanTemplate(v: unknown): ReelTemplate | null {
  const t = v as any
  if (!t || typeof t !== 'object' || t.v !== TEMPLATE_VERSION) return null
  const end = ms(t.duration_ms, 10 * 60_000)
  const slots = list(t.slots).map((s): TemplateSlot => ({
    start_ms: ms(s?.start_ms, end), end_ms: ms(s?.end_ms, end), layout: oneOf(s?.layout, REEL_LAYOUTS, 'full'), crop: crop(s?.crop),
    speed: r4(num(s?.speed, 0.25, 4, 1)), transition_in: { type: oneOf(s?.transition_in?.type, REEL_TRANSITIONS, 'cut'), ms: ms(s?.transition_in?.ms, 3000) }, score: score(s?.score),
  })).filter(s => s.end_ms > s.start_ms)
  if (!end || !slots.length) return null
  const styles = [...new Set(list(t.captions?.styles).filter(s => REEL_CAPTION_STYLES.includes(s)))].slice(0, 3) as string[]
  return {
    v: TEMPLATE_VERSION, duration_ms: end, aspect: oneOf(t.aspect, ['9:16', '4:5', '1:1', '16:9'], '9:16'), fps: r4(num(t.fps, 1, 240, 30)), kind: oneOf(t.kind, ['talking', 'montage'], 'talking'),
    slots,
    texts: list(t.texts).map((x): TemplateText => ({
      start_ms: ms(x?.start_ms, end), end_ms: ms(x?.end_ms, end), box: box(x?.box), size: r4(num(x?.size, 0.01, 0.5, 0.04)), color: colour(x?.color),
      font: oneOf(x?.font, REEL_FONTS, DEFAULT_FONT), animation: oneOf(x?.animation, REEL_TEXT_ANIMATIONS, 'none'), placeholder: PLACEHOLDER, score: score(x?.score),
    })).filter(x => x.end_ms > x.start_ms && x.box[2] > 0 && x.box[3] > 0),
    captions: { on: t.captions?.on === true, styles: styles.length ? styles : [DEFAULT_STYLE], position: oneOf(t.captions?.position, ['top', 'middle', 'bottom'], 'bottom'), score: score(t.captions?.score) },
    music: { tempo: Math.round(num(t.music?.tempo, 0, 300) * 10) / 10, beats: times(t.music?.beats, end), downbeats: times(t.music?.downbeats, end), score: score(t.music?.score) },
    look: { brightness: r4(num(t.look?.brightness, -1, 1, 0)), contrast: r4(num(t.look?.contrast, -1, 1, 0)), saturation: r4(num(t.look?.saturation, -1, 1, 0)), score: score(t.look?.score) },
  }
}
