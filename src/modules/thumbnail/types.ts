// What a clip's thumbnail is made of: the worker's words and photos (shortcut-b lib/thumbPlan.ts, jobs/thumbnail.ts),
// what the user chose, and the list of styles. No browser code here: the server uses it too.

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
}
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
}
export interface ThumbBrand { logo: string | null; ratio: number | null; name: string; colors: string[] }

/** Every piece of text a cover can show; what was typed replaces the AI's */
export const TEXT_FIELDS = {
  top: 'First line', key: 'Big word', bottom: 'Last line', qTop: 'First line', qKey: 'Big word', qBottom: 'Last line',
  n: 'Number', nTop: 'Line under it', nBottom: 'Last line', topic: 'Top word', label: 'Small label', strip: 'Bottom strip', name: 'Name',
} as const
export type TextField = keyof typeof TEXT_FIELDS
export type Texts = Record<TextField, string>
export interface ThumbChoice { style: number | null; photo: number; texts: Partial<Texts>; /** null: the AI's; 'none': no sticker, circle or arrow */ sticker: string | null }

export type ThumbState =
  | { clip_id: string; status: 'none' | 'queued' | 'running' | 'failed' | 'unavailable' | 'no_words'; more?: undefined }
  | { clip_id: string; status: 'done'; more: boolean; plan: ThumbPlan; photos: ThumbPhoto[]; choice: ThumbChoice | null; brand: ThumbBrand | null; changed: boolean }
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

const FOR_TONE: Record<Tone, number[]> = {
  warning: [2, 1, 15, 6, 12, 14], shock: [1, 5, 19, 2, 4, 13], emotional: [11, 12, 6, 9, 8, 14], funny: [19, 3, 20, 1, 4, 10],
  motivational: [11, 4, 1, 6, 10, 3], educational: [6, 3, 20, 7, 1, 10], business: [10, 6, 4, 7, 1, 8], news: [15, 2, 14, 6, 12, 3],
  debate: [2, 9, 1, 12, 5, 15], mystery: [13, 11, 12, 18, 5, 14], calm: [7, 8, 6, 9, 11, 10],
}

/** All 20 styles, those that suit this clip first */
export function styleOrder(plan: ThumbPlan, photo: ThumbPhoto | undefined): number[] {
  const first = [...(FOR_TONE[plan.tone] ?? FOR_TONE.educational)]
  if (plan.question) first.splice(2, 0, 17)
  if (plan.number) first.splice(2, 0, 16)
  const last = [...(plan.question ? [] : [17]), ...(plan.number ? [] : [16]), 
    // (a face not big enough in the video to fill the cover)
    ...(!photo?.head || photo.soft || photo.head.chin - photo.head.top < 300 ? [5] : [])]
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
/** What the browser sends to keep, made safe */
export function cleanChoice(raw: unknown): ThumbChoice {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const t = (o.texts && typeof o.texts === 'object' ? o.texts : {}) as Record<string, unknown>
  const texts: Partial<Texts> = {}
  for (const k of Object.keys(TEXT_FIELDS) as TextField[]) if (typeof t[k] === 'string') texts[k] = [...(t[k] as string).replace(/\s+/g, ' ')].slice(0, MAX_TEXT).join('')
  return {
    style: STYLES.some(s => s.id === o.style) ? o.style as number : null,
    photo: Number.isInteger(o.photo) ? Math.min(9, Math.max(0, o.photo as number)) : 0,
    texts, sticker: o.sticker === 'none' || (STICKERS as readonly unknown[]).includes(o.sticker) ? o.sticker as string : null,
  }
}
