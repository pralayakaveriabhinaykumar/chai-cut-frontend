// What a clip's thumbnail is made of: the worker's words and photos (shortcut-b lib/thumbPlan.ts, jobs/thumbnail.ts),
// what the user chose, and the list of styles. No browser code here: the server uses it too.

import { FONT_NAMES } from './fontList'

export interface Rows { top: string; key: string; bottom: string }
export type Tone = 'warning' | 'shock' | 'emotional' | 'funny' | 'motivational' | 'educational' | 'business' | 'news' | 'debate' | 'mystery' | 'calm'
export interface ThumbPlan {
  tone: Tone
  text: Rows
  question: Rows | null
  number: { n: string; top: string; bottom: string } | null
  topic: string
  label: string
  strip: string
  stickers: string[]
  /** Up to 5 titles to choose from, the best (text) first; older covers: none (the Title tab shows text) */
  titles?: Rows[]
  /** 'title': from before 2026-12-08, when a clip without captions got its title; made again (services/thumbnails.ts) */
  from?: 'ai' | 'typed' | 'title'
  /** The language chosen for the words (none: before 2026-12-10) */
  lang?: ThumbLang
  /** Covers the AI art director designed (shortcut-b lib/thumbDesign.ts), shown first (user, 2026-12-13); none: covers from before, or none made */
  designs?: Design[]
}
/**
 * A cover the AI designed: each choice is one the design engine draws (design.ts). Shown as style DESIGN_BASE + its
 * place in the list, so the choice of style and the user's changes work as for the 20
 */
export interface Design {
  name: string; idea: string
  words: 'main' | 'question' | 'number'; place: 'top' | 'bottom'; font: 'heavy' | 'sans' | 'serif' | 'round'
  text: string; key: string; accent: string
  holder: 'none' | 'box' | 'banner' | 'torn' | 'note' | 'tag' | 'bubble' | 'strip' | 'underline' | 'mark'
  /** frame: a still of the clip; photo: a stock photo of what the clip is about (`url` for either, signed by the server from the worker's key) */
  back: { kind: 'blur' | 'frame' | 'photo' | 'color' | 'split' | 'torn' | 'rays' | 'halftone' | 'burst' | 'spotlight' | 'vs'; url?: string; colors: [string, string]; dark: number }
  /** Emojis that fit what is said (the emoji library: public/thumbnail/stickers/<name>.webp); none on covers before 2026-12-13 */
  emojis?: string[]
  people: Array<{ who: string | null; photo: number; side: 'left' | 'center' | 'right'; size: 'big' | 'medium' | 'small' }>
  outline: string | null; chip: 'none' | 'label' | 'strip'; sticker: boolean
}
/** The first design's style id; the designs are 100, 101… (at most MAX_DESIGNS) */
export const DESIGN_BASE = 100
export const MAX_DESIGNS = 6
export const isDesign = (style: number) => style >= DESIGN_BASE && style < DESIGN_BASE + MAX_DESIGNS
export const designOf = (plan: ThumbPlan, style: number): Design | undefined => (isDesign(style) ? plan.designs?.[style - DESIGN_BASE] : undefined)
/**
 * The cover's language (user, 2026-12-10): English; the language spoken, in its own letters (native); or in English
 * letters (hybrid, "ee cinema tanadi")
 */
export type ThumbLang = 'english' | 'native' | 'hybrid'
export const LANGS: readonly ThumbLang[] = ['english', 'native', 'hybrid']
/** A clip's cover language: its own (or the one it will be made in), whether it is spoken in an Indian language (else
 *  English only), and the one new titles are being written in */
export interface LangInfo { indic: boolean; now: ThumbLang; pending: ThumbLang | null }
export interface ThumbPhoto {
  /** The person cut out (see-through round them), or with `scene` a whole frame (nobody in the clip) */
  url: string
  /** A small blurred piece of the same frame without the person */
  bg: string
  w: number
  h: number
  scene: boolean
  /** A small face in the video: blurry when shown big */
  soft: boolean
  /** In the cut-out's pixels: the head's middle, the top of the hair, the chin */
  head: { cx: number; top: number; chin: number } | null
  /** The sides of the cut-out the person runs off */
  touch: { l: boolean; r: boolean; b: boolean } | null
  /** Several people together (head: their middle, one head's size) */
  group?: boolean
  /** Head and shoulders only (someone standing behind others) */
  bust?: boolean
}
/** Someone found in the clip, to put on the cover (People tab) */
export interface ThumbPerson { id: string; face: string; auto: boolean; /** How much of the clip they are in, 0–1 (null: covers made before 2026-12-09) */ share: number | null; /** Their frames as the tools saw them can be shown (FRAME_STRIP) */ frames?: boolean }
/**
 * A person's faces through the clip as the tools saw them (People tab, for testing on QA; user 2026-12-18): one picture of
 * the faces, `cols` across, each `tile` big; per face [1/100 s from the clip's start or -1, score 0–100, marks (FRAME_MARK),
 * why it is weak (FRAME_WHY)]
 */
export interface PersonFrames { sheet: string; tile: number; cols: number; items: number[][] }
export const FRAME_MARK = { tried: 1, cut: 2, kept: 4, exact: 8 } as const
export const FRAME_WHY: Array<[number, string]> = [[1, 'eyes shut'], [2, 'turned away'], [4, 'blurry'], [8, 'small'], [16, 'at the edge'], [32, 'someone close']]
/** People cut out for the cover: by their ids joined, "p1" or "p0+p2" */
export type ThumbPick = { status: 'making' | 'done' | 'failed'; photos?: ThumbPhoto[] }
export interface ThumbBrand { logo: string | null; ratio: number | null; name: string; colors: string[] }

/** Every piece of text a cover can show; what was typed replaces the AI's */
export const TEXT_FIELDS = {
  top: 'First line', key: 'Big word', bottom: 'Last line', qTop: 'First line', qKey: 'Big word', qBottom: 'Last line',
  n: 'Number', nTop: 'Line under it', nBottom: 'Last line', topic: 'Top word', label: 'Small label', strip: 'Bottom strip', name: 'Name',
} as const
export type TextField = keyof typeof TEXT_FIELDS
export type Texts = Record<TextField, string>
export interface ThumbChoice { style: number | null; photo: number; texts: Partial<Texts>; /** null: the AI's; 'none': no sticker, circle or arrow */ sticker: string | null; /** The user's own changes, for each style they changed */ custom?: Record<string, Custom>; /** Who is on the cover: a pick's key; none: the one talking */ who?: string | null }

/** What the user did to a thing the style put there: moved (cover units), sized, turned (radians), its place front to back */
export interface Change {
  dx?: number; dy?: number; s?: number; r?: number; z?: number; hide?: boolean; color?: string
  // A line of words' own look (user, 2026-12-10: every option for the title). Unset: the style's
  /** The letters fade from `color` (top) to this (bottom) */
  color2?: string
  /** One of the four faces (its script's own font), or a font of the list (fontList.ts) */
  font?: string
  /** Capitals, small letters, or as typed (the style: capitals in its heavy font for English) */
  caps?: 'upper' | 'lower' | 'as'
  /** null: none, the style's taken off */
  outline?: string | null; outlineW?: number
  shadow?: 'none' | 'soft' | 'hard' | 'glow'; shadowColor?: string
  /** A rounded box behind the line */
  bg?: string | null
  /** See-through: 1 solid */
  alpha?: number
}
export const SHADOWS = ['none', 'soft', 'hard', 'glow'] as const
/** Something the user added. x, y: its middle; size: letters' height, or its width */
export interface CoverItem {
  id: string; type: 'text' | 'photo' | 'sticker' | 'ring' | 'arrow'; x: number; y: number; size: number; r: number; z?: number
  text?: string; font?: 'heavy' | 'sans' | 'serif' | 'round'; color?: string; outline?: string | null; bg?: string | null
  /** photo: its file in storage, height ÷ width, and shape */
  key?: string; ratio?: number; shape?: 'square' | 'round' | 'circle'; sticker?: string
}
export interface Custom { o: Record<string, Change>; items: CoverItem[] }
export const MAX_ITEMS = 30

export type ThumbState =
  | { clip_id: string; status: 'none' | 'queued' | 'running' | 'failed' | 'unavailable'; more?: undefined; lang?: LangInfo }
  /** No captions. credits: what making them costs (0: nothing); captions: being made now, or made and nobody spoke */
  | { clip_id: string; status: 'no_words'; more?: undefined; credits: number; captions: 'making' | 'silent' | 'failed' | null; lang?: LangInfo }
  | { clip_id: string; status: 'done'; more: boolean; plan: ThumbPlan; photos: ThumbPhoto[]; choice: ThumbChoice | null; brand: ThumbBrand | null; changed: boolean; /** Links to the photos the user added, by key */ uploads: Record<string, string>; /** Everyone found who cut out cleanly, their face from their best cut-out (none: covers from before 2026-12-09) */ people: ThumbPerson[]; /** Others still being cut out: more of them may come */ finding: boolean; picks: Record<string, ThumbPick>; lang?: LangInfo }
export type ThumbReady = Extract<ThumbState, { status: 'done' }>

export const STICKERS = ['pill', 'bone', 'syringe', 'stethoscope', 'blood', 'heart', 'brain', 'tooth', 'lungs', 'money-bag', 'cash', 'coin', 'chart-up', 'chart-down',
  'bank', 'briefcase', 'house', 'car', 'bike', 'plane', 'train', 'phone', 'laptop', 'books', 'graduation', 'trophy', 'medal', 'crown', 'fire', 'star', 'rocket', 'bulb',
  'target', 'clock', 'calendar', 'camera', 'clapper', 'mic', 'music', 'cricket', 'football', 'rice', 'food', 'apple', 'milk', 'egg', 'coffee', 'cake', 'salt', 'water',
  'scales', 'police', 'lock', 'key', 'gift', 'ring', 'temple', 'diya', 'plant', 'tree', 'dog', 'cat', 'bell', 'magnifier', 'gem', 'ballot', 'megaphone', 'broken-heart',
  'laugh', 'robot', 'document', 'boom', 'eyes', 'warning'] as const

const MAIN: TextField[] = ['top', 'key', 'bottom']
export const STYLES: Array<{ id: number; name: string; fields: TextField[] }> = [
  { id: 1, name: 'Yellow drama', fields: MAIN }, { id: 2, name: 'Red alert', fields: MAIN }, { id: 3, name: 'Solid colour', fields: MAIN },
  { id: 4, name: 'Text behind', fields: MAIN }, { id: 5, name: 'Close-up', fields: MAIN }, { id: 6, name: 'Clean white', fields: MAIN },
  { id: 7, name: 'Minimal', fields: MAIN }, { id: 8, name: 'Magazine', fields: ['topic', ...MAIN, 'label'] }, { id: 9, name: 'Podcast quote', fields: [...MAIN, 'name'] },
  { id: 10, name: 'Brand card', fields: MAIN }, { id: 11, name: 'Movie poster', fields: MAIN }, { id: 12, name: 'Black and white', fields: MAIN },
  { id: 13, name: 'Dark mystery', fields: MAIN }, { id: 14, name: 'Torn paper', fields: MAIN }, { id: 15, name: 'Breaking news', fields: ['label', ...MAIN, 'strip'] },
  { id: 16, name: 'Big number', fields: ['n', 'nTop', 'nBottom'] }, { id: 17, name: 'Question', fields: ['qTop', 'qKey', 'qBottom'] }, { id: 18, name: 'Neon', fields: MAIN },
  { id: 19, name: 'Comic', fields: MAIN }, { id: 20, name: 'Sticky notes', fields: MAIN },
]
/** How many styles show before "More styles" */
export const FIRST_STYLES = 6
/** How many show before "More styles": the designs when there are some (the 20 styles below them), else the first 6 */
export const firstOf = (plan: ThumbPlan) => plan.designs?.length || FIRST_STYLES
/** A style's name, or a design's */
export const styleName = (plan: ThumbPlan, style: number) => designOf(plan, style)?.name ?? STYLES.find(s => s.id === style)?.name ?? 'Cover'
/** The words a style shows, to type over */
export function fieldsOf(plan: ThumbPlan, style: number): TextField[] {
  const d = designOf(plan, style)
  if (!d) return STYLES.find(s => s.id === style)?.fields ?? []
  const words: TextField[] = d.words === 'question' ? ['qTop', 'qKey', 'qBottom'] : d.words === 'number' ? ['n', 'nTop', 'nBottom'] : MAIN
  return [...(d.chip === 'label' ? ['label' as const] : []), ...words, ...(d.chip === 'strip' ? ['strip' as const] : [])]
}

const FOR_TONE: Record<Tone, number[]> = {
  warning: [2, 1, 15, 6, 12, 14], shock: [1, 5, 19, 2, 4, 13], emotional: [11, 12, 6, 9, 8, 14], funny: [19, 3, 20, 1, 4, 10],
  motivational: [11, 4, 1, 6, 10, 3], educational: [6, 3, 20, 7, 1, 10], business: [10, 6, 4, 7, 1, 8], news: [15, 2, 14, 6, 12, 3],
  debate: [2, 9, 1, 12, 5, 15], mystery: [13, 11, 12, 18, 5, 14], calm: [7, 8, 6, 9, 11, 10],
}

/**
 * The 20 pre-built styles: switched off while the designed covers are tested (user, 2026-12-13). A cover with no designs
 * (words the user typed, nobody in the clip, or the AI gave none) still gets them: else it would have none
 */
export const PREBUILT = false
/**
 * Pictures on covers: the picture backgrounds (a stock photo, a frame of the clip, the person's place blurred), emojis and
 * the object sticker. Off (user 2026-12-19: "remove all background images and the object sticker too", to be reworked
 * properly): covers made before are drawn without them too (asDrawn), and no sticker is put on by itself (draw.ts).
 * The backend has the same switch (lib/thumbDesign.ts PICTURES)
 */
export const COVER_PICTURES = false
/** A design as drawn: with pictures off, a picture background is drawn as its two colours, with no emojis or sticker */
export const asDrawn = (d: Design): Design => (COVER_PICTURES ? d : {
  ...d, emojis: [], sticker: false,
  back: d.back.kind === 'blur' || d.back.kind === 'frame' || d.back.kind === 'photo' ? { kind: 'color', colors: d.back.colors, dark: d.back.dark } : d.back,
})
/** Each person's frames under the People tab (user 2026-12-18: every account, for testing on QA). SET false BEFORE LIVE */
export const FRAME_STRIP = true
/** Designs are still to come for this cover: with PREBUILT off it shows as being made till then (services/thumbnails.ts) */
export const designsDue = (plan: ThumbPlan, photo: { scene?: boolean } | undefined, more: boolean) => more && !plan.designs?.length && plan.from !== 'typed' && !!photo && !photo.scene
/** The designs first (when there are some), then the 20 styles, those that suit this clip first (with PREBUILT off: only when there are no designs) */
export function styleOrder(plan: ThumbPlan, photo: ThumbPhoto | undefined): number[] {
  const designs = (plan.designs ?? []).slice(0, MAX_DESIGNS).map((_, i) => DESIGN_BASE + i)
  return [...designs, ...(PREBUILT || !designs.length ? styleOrder20(plan, photo) : [])]
}
function styleOrder20(plan: ThumbPlan, photo: ThumbPhoto | undefined): number[] {
  const first = [...(FOR_TONE[plan.tone] ?? FOR_TONE.educational)]
  if (plan.question) first.splice(2, 0, 17)
  if (plan.number) first.splice(2, 0, 16)
  const last = [...(plan.question ? [] : [17]), ...(plan.number ? [] : [16]), 
    // (a face not big enough in the video to fill the cover; a group has no one face to fill it with, nor one head to stand
    // in front of the big word)
    ...(!photo?.head || photo.soft || photo.group || photo.head.chin - photo.head.top < 300 ? [5] : []), ...(photo?.group ? [4] : [])]
  const all = [...new Set([...first, ...STYLES.map(s => s.id)])]
  return [...all.filter(i => !last.includes(i)), ...last.reverse()]
}

/**
 * The words on the cover: typed, else the AI's. A style whose own words are missing (no question, no number in
 * the clip) shows the main ones, in reading order.
 */
export function textsOf(plan: ThumbPlan, choice: ThumbChoice | null, brand: ThumbBrand | null): Texts {
  const t = choice?.texts ?? {}
  const main: Rows = { top: t.top ?? plan.text.top, key: t.key ?? plan.text.key, bottom: t.bottom ?? plan.text.bottom }
  const q = plan.question ?? main
  const n = plan.number ?? (main.top ? { n: main.top, top: main.key, bottom: main.bottom } : { n: main.key, top: '', bottom: main.bottom })
  return {
    ...main, qTop: t.qTop ?? q.top, qKey: t.qKey ?? q.key, qBottom: t.qBottom ?? q.bottom, n: t.n ?? n.n, nTop: t.nTop ?? n.top, nBottom: t.nBottom ?? n.bottom,
    topic: t.topic ?? (plan.topic || main.key), label: t.label ?? plan.label, strip: t.strip ?? plan.strip, name: t.name ?? brand?.name ?? '',
  }
}

export const MAX_TEXT = 60
const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 1000) / 1000 : undefined)
const hex = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined)
const pick = <T extends string>(v: unknown, all: readonly T[]) => (all.includes(v as T) ? v as T : undefined)
/** Where a clip's added photos are kept */
export const uploadPrefix = (clipId: string) => `thumb-photos/${clipId}/`
const tidy = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

function cleanCustom(raw: unknown, clipId: string): Custom {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { o?: unknown; items?: unknown }, o: Custom['o'] = {}
  for (const [id, v] of Object.entries((r.o && typeof r.o === 'object' ? r.o : {}) as Record<string, Change>).slice(0, 40)) {
    if (!/^[a-z][a-z0-9-]{0,30}$/i.test(id) || !v || typeof v !== 'object') continue
    o[id] = tidy({
      dx: num(v.dx, -2000, 2000), dy: num(v.dy, -3000, 3000), s: num(v.s, .1, 8), r: num(v.r, -7, 7), z: num(v.z, -1e4, 1e6), hide: v.hide === true || undefined, color: hex(v.color),
      color2: hex(v.color2), font: pick(v.font, ['heavy', 'sans', 'serif', 'round'] as const) ?? (typeof v.font === 'string' && FONT_NAMES.has(v.font) ? v.font : undefined), caps: pick(v.caps, ['upper', 'lower', 'as'] as const),
      outline: v.outline === null ? null : hex(v.outline), outlineW: num(v.outlineW, 0, 60), shadow: pick(v.shadow, SHADOWS), shadowColor: hex(v.shadowColor),
      bg: v.bg === null ? null : hex(v.bg), alpha: num(v.alpha, .1, 1),
    })
  }
  const items = (Array.isArray(r.items) ? r.items : []).slice(0, MAX_ITEMS).flatMap((v): CoverItem[] => {
    const type = pick(v?.type, ['text', 'photo', 'sticker', 'ring', 'arrow'] as const)
    if (!type || typeof v.id !== 'string' || !/^x-[a-z0-9]{1,20}$/.test(v.id)) return []
    // (only a photo added to this clip)
    const key = type === 'photo' && typeof v.key === 'string' && v.key.startsWith(uploadPrefix(clipId)) && /^[\w-]+\.(webp|png|jpg)$/.test(v.key.slice(uploadPrefix(clipId).length)) ? v.key as string : undefined
    const sticker = pick(v.sticker, STICKERS)
    if ((type === 'photo' && !key) || (type === 'sticker' && !sticker)) return []
    return [tidy({
      id: v.id as string, type, x: num(v.x, -1000, 2080) ?? 540, y: num(v.y, -1000, 2920) ?? 960, size: num(v.size, 20, 3000) ?? 200, r: num(v.r, -7, 7) ?? 0, z: num(v.z, -1e4, 1e6),
      text: type === 'text' ? String(v.text ?? '').slice(0, 200) : undefined, font: pick(v.font, ['heavy', 'sans', 'serif', 'round'] as const), color: hex(v.color),
      outline: v.outline === null ? null : hex(v.outline), bg: v.bg === null ? null : hex(v.bg), key, ratio: num(v.ratio, .1, 10), shape: pick(v.shape, ['square', 'round', 'circle'] as const), sticker,
    })]
  })
  return { o, items }
}

/** A pick's key: people's ids in order, joined ("p0+p2") */
export const WHO = /^p\d(\+p\d){0,7}$/
export const whoKey = (ids: string[]) => [...new Set(ids)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).join('+')
/** The photos a cover is drawn from: the people picked (when cut out), else the one talking */
export function photosOf(t: ThumbReady, who: string | null | undefined): ThumbPhoto[] {
  const p = who ? t.picks?.[who] : undefined
  return p?.status === 'done' && p.photos?.length ? p.photos : t.photos
}
/** The covers' people, ready to draw: the one talking, then each pick cut out (the next people, a group of them…) */
export function readyWhos(t: ThumbReady): Array<string | null> {
  const offered = new Set(t.people.map(p => p.id))
  // (picks of people since left out are not offered; the one talking alone is the covers' own photos)
  return [null, ...Object.entries(t.picks ?? {}).filter(([k, p]) => p.status === 'done' && p.photos?.length && k.split('+').every(id => offered.has(id))).map(([k]) => k)]
}

/** Who the first covers show in turn when Mixed is picked: the one talking, the next two people (talking most first),
 *  then the groups (everyone's single cut-out is ready now, 2026-12-10: not all of them in turn) */
export function mixedWhos(t: ThumbReady): Array<string | null> {
  const whos = readyWhos(t)
  const singles = t.people.filter(p => !p.auto && whos.includes(p.id)).map(p => p.id).slice(0, 2)
  return [null, ...singles, ...whos.filter(k => k?.includes('+'))]
}

/** What the browser sends to keep, made safe */
export function cleanChoice(raw: unknown, clipId = ''): ThumbChoice {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const t = (o.texts && typeof o.texts === 'object' ? o.texts : {}) as Record<string, unknown>
  const texts: Partial<Texts> = {}
  for (const k of Object.keys(TEXT_FIELDS) as TextField[]) if (typeof t[k] === 'string') texts[k] = [...(t[k] as string).replace(/\s+/g, ' ')].slice(0, MAX_TEXT).join('')
  const custom: Record<string, Custom> = {}
  for (const id of [...STYLES.map(s => s.id), ...Array.from({ length: MAX_DESIGNS }, (_, i) => DESIGN_BASE + i)]) {
    const c = (o.custom as Record<string, unknown> | undefined)?.[id]
    if (c) custom[id] = cleanCustom(c, clipId)
  }
  return {
    style: STYLES.some(s => s.id === o.style) || (Number.isInteger(o.style) && isDesign(o.style as number)) ? o.style as number : null,
    photo: Number.isInteger(o.photo) ? Math.min(9, Math.max(0, o.photo as number)) : 0,
    ...(Object.keys(custom).length ? { custom } : {}),
    ...(typeof o.who === 'string' && WHO.test(o.who) ? { who: o.who } : {}),
    texts, sticker: o.sticker === 'none' || (STICKERS as readonly unknown[]).includes(o.sticker) ? o.sticker as string : null,
  }
}
