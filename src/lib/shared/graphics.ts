/**
 * A pro edit's motion graphics, editable in the editor (overlays.graphic, 14 Dec 2026). The graphic is the scene the
 * pro edit's renderer drew (public/scenes/scenes.html — the worker's src/scripts/multitake/scenes/, copied by
 * scripts/sync-scenes.mjs): its words and colours are changed here, it is shown live while picked or changed
 * (components/editor/GraphicFrame.tsx), and the export draws a changed one again with the same page (worker
 * lib/graphics.ts redrawEditedGraphics).
 */
import type { GraphicLayer, GraphicPicture, GraphicScene } from './types'

/** The words in a graphic a creator would want to change, by the key they sit under (as the pro edit's Edit video
 *  screen names them: the worker's lib/proEditManual.ts TEXT_KEYS) */
export const GRAPHIC_TEXT_KEYS: Record<string, string> = {
  title: 'Title', text: 'Text', heading: 'Heading', label: 'Label', sub: 'Small line', subtitle: 'Subtitle', kicker: 'Kicker',
  value_text: 'Result', from_label: 'Low end', to_label: 'High end', unit: 'Unit', end_text: 'Final word', name: 'Name',
  cta: 'Call to action', handle: 'Handle', button: 'Button', left_label: 'Left', right_label: 'Right', value: 'Value',
}

export interface GraphicField { path: string; label: string; value: string }

/** Groups in a graphic's data that are settings, not words (a placement's "name: low" showed as a word to change, QA
 *  14 Dec 2026) — the worker's lib/proEditManual.ts skips the same */
const NOT_WORDS = new Set(['place', 'face', 'colors', 'box', 'layout', 'pin', 'avoid', 'look', 'style', 'under', 'under_hi', 'palette', 'chrome'])

/** Every changeable word in the graphic's data, in reading order: { path: 'items.1.value', label: 'Value 2', value } */
export function graphicFields(spec: GraphicScene | null | undefined): GraphicField[] {
  const out: GraphicField[] = []
  const walk = (v: unknown, path: string[], n: number | null) => {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, [...path, String(i)], i)); return }
    if (!v || typeof v !== 'object') return
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k.startsWith('_')) continue   // (an icon's SVG, the code's own notes)
      if ((typeof x === 'string' || typeof x === 'number') && GRAPHIC_TEXT_KEYS[k] && String(x).trim()) {
        out.push({ path: [...path, k].join('.'), label: GRAPHIC_TEXT_KEYS[k] + (n != null ? ` ${n + 1}` : ''), value: String(x) })
      } else if (x && typeof x === 'object' && !NOT_WORDS.has(k)) walk(x, [...path, k], Array.isArray(x) ? null : n)
    }
  }
  walk(spec?.data ?? {}, [], null)
  return out
}

/** A copy of `obj` with the value at `path` ('items.1.value') set; never touches __proto__ and friends */
export function withPath<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split('.')
  if (keys.some(k => k === '__proto__' || k === 'constructor' || k === 'prototype')) return obj
  const copy = (Array.isArray(obj) ? [...obj] : { ...(obj as object) }) as Record<string, unknown>
  if (keys.length === 1) { copy[keys[0]] = value; return copy as T }
  const [head, ...rest] = keys
  copy[head] = withPath((copy[head] ?? (/^\d+$/.test(rest[0]) ? [] : {})) as unknown, rest.join('.'), value)
  return copy as T
}

/** The graphic with one of its words changed (marked edited: the export draws it again) */
export function withGraphicText(g: GraphicLayer, path: string, value: string): GraphicLayer {
  return { ...g, spec: { ...g.spec, data: withPath(g.spec.data ?? {}, path, value) }, edited: true }
}

/** The colours a creator can change: the look's accent, its words, its cards */
export const GRAPHIC_COLOURS = [['accent', 'Accent'], ['text', 'Words'], ['surface', 'Card']] as const
export type GraphicColour = typeof GRAPHIC_COLOURS[number][0]
const DEFAULT_PALETTE: Record<GraphicColour, string> = { accent: '#C8FF00', text: '#F4F4F6', surface: '#16161C' }

export function graphicColour(g: GraphicLayer, k: GraphicColour): string {
  const v = g.spec.look?.palette?.[k]
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : DEFAULT_PALETTE[k]
}

/** The graphic with a colour of its look changed (the accent on video too: captions read accent_on_video first) */
export function withGraphicColour(g: GraphicLayer, k: GraphicColour, hex: string): GraphicLayer {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return g
  const look = g.spec.look ?? {}
  const palette: Record<string, string> = { ...(look.palette ?? {}), [k]: hex.toUpperCase() }
  if (k === 'accent' && palette.accent_on_video) palette.accent_on_video = hex.toUpperCase()
  return { ...g, spec: { ...g.spec, look: { ...look, palette } }, edited: true }
}

/**
 * Markup a graphic may carry (an icon's SVG is laid in as markup by the renderer): no scripts, no event handlers, no
 * javascript: links, nothing foreign inside an SVG. The data comes back from the browser on every save and is drawn by
 * our renderer — and shown in the editor (in a sandboxed frame, too).
 */
export function cleanMarkup(s: string): string {
  return s
    .replace(/<\s*(script|iframe|object|embed|foreignObject|link|meta|style)\b[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi, '')
    .replace(/<\s*\/?\s*(script|iframe|object|embed|foreignObject|link|meta|style)\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|xlink:href)\s*=\s*("|')?\s*(javascript|data:text\/html|vbscript):[^"'>\s]*("|')?/gi, '')
}

function cleanDeep(v: unknown, depth = 0): unknown {
  if (depth > 12) return null
  if (typeof v === 'string') return v.length > 200_000 ? v.slice(0, 200_000) : (v.includes('<') || /script:/i.test(v) ? cleanMarkup(v) : v)
  if (Array.isArray(v)) return v.slice(0, 500).map(x => cleanDeep(x, depth + 1))
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') out[k] = cleanDeep(x, depth + 1)
    return out
  }
  return typeof v === 'number' || typeof v === 'boolean' || v === null ? v : null
}

/** The graphic as it is saved: cleaned (cleanMarkup), its pictures by R2 key only (the signed link expires) */
export function graphicForSave(g: GraphicLayer | null | undefined): GraphicLayer | null {
  if (!g || typeof g !== 'object' || !g.spec || typeof g.spec !== 'object' || Array.isArray(g.spec)) return null
  const spec = cleanDeep(g.spec) as GraphicScene
  for (const k of ['glass_image', 'bg_image'] as const) {
    const pic = spec[k]
    if (pic && typeof pic === 'object') spec[k] = (pic as GraphicPicture).r2 ? { r2: (pic as GraphicPicture).r2 } : null
  }
  // (an object sticker's cut-out: by its key only, as the pictures above)
  const dataPic = (spec.data as { picture?: unknown } | undefined)?.picture
  if (dataPic && typeof dataPic === 'object') spec.data = { ...spec.data, picture: (dataPic as GraphicPicture).r2 ? { r2: (dataPic as GraphicPicture).r2 } : null }
  const box = Array.isArray(g.box) && g.box.length === 4 && g.box.every(n => typeof n === 'number' && isFinite(n) && n >= -1 && n <= 2)
    ? g.box.map(n => Math.round(n * 10000) / 10000) as [number, number, number, number] : null
  return { v: Number(g.v) || 1, spec, edited: !!g.edited, ...(g.renderer ? { renderer: String(g.renderer) } : {}),
    ...(g.drawn_at ? { drawn_at: String(g.drawn_at) } : {}), ...(box ? { box } : {}), ...(g.behind ? { behind: true } : {}) }
}

/** The scene as the live renderer takes it: its pictures as their signed links */
export function sceneForPreview(spec: GraphicScene): GraphicScene {
  const out: GraphicScene = { ...spec }
  for (const k of ['glass_image', 'bg_image'] as const) {
    const pic = spec[k]
    if (pic && typeof pic === 'object') {
      if ((pic as GraphicPicture).url) out[k] = (pic as GraphicPicture).url
      else delete out[k]
    }
  }
  const dataPic = (spec.data as { picture?: unknown } | undefined)?.picture
  if (dataPic && typeof dataPic === 'object') out.data = { ...spec.data, picture: (dataPic as GraphicPicture).url ?? null }
  return out
}

/** A graphic's design by name, as the editor shows it ("Two cards", "Sticker") */
export const GRAPHIC_NAMES: Record<string, string> = {
  reel_title: 'Title', reel_end: 'End card', step_title: 'Step', custom: 'Animation',
  card_pair: 'Two cards', side_card: 'Side card', sticker: 'Sticker', meter: 'Meter', cta_bar: 'Call to action', chips: 'Chips',
  list: 'List', steps: 'Steps', counter: 'Counter', title: 'Title', lower_third: 'Name tag', bracket: 'Bracket', checklist: 'Checklist',
  app_pair: 'Two apps', app_row: 'Apps', product_card: 'Product card', type: 'Designed words', doodle: 'Doodle', quote: 'Quote',
  big_word: 'Big word', marker: 'Numbered point', prompt_box: 'Prompt box', viewfinder: 'REC frame', logo_pop: 'Logo', object_pop: 'Object sticker', progress: 'Progress bar', spotlight: 'Spotlight',
  headline_wall: 'Headlines', cover: 'Cover', diagram: 'Diagram', gauge: 'Gauge',
  bars: 'Bar chart', before_after: 'Before and after', cards3d: 'Cards', code: 'Code', countdown: 'Countdown', endcard: 'End card',
  fan: 'Card fan', headline: 'Headline', kinetic: 'Moving words', leak: 'Light leak', logos: 'Logos', mosaic: 'Mosaic', phone: 'Phone',
  phone3d: 'Phone', showcase: 'Showcase', stat: 'Number', title3d: 'Title', versus: 'Versus',
  around: 'Around you', name_big: 'Big name', people: 'People', trend: 'Trend line',
}
export const graphicName = (spec: GraphicScene | null | undefined) => GRAPHIC_NAMES[String(spec?.template ?? '')] ?? 'Graphic'

/** A full-screen / split graphic playing in the video's parts (crop_boxes.graphic): one scene video, maybe over several
 *  parts (a scene running across a cut is split) — changed once, for all of them */
export interface SceneGraphic { videoId: string; graphic: GraphicLayer; start_ms: number; end_ms: number; parts: string[] }

export function sceneGraphicsOf(segments: { id: string; start_ms: number; end_ms: number; crop_boxes: { source_video_id: string | null; graphic?: GraphicLayer | null; hidden?: boolean }[] }[]): SceneGraphic[] {
  const by = new Map<string, SceneGraphic>()
  for (const seg of segments) for (const b of seg.crop_boxes) {
    if (!b.source_video_id || !b.graphic?.spec || b.hidden) continue
    const had = by.get(b.source_video_id)
    if (had) { had.start_ms = Math.min(had.start_ms, seg.start_ms); had.end_ms = Math.max(had.end_ms, seg.end_ms); had.parts.push(seg.id) }
    else by.set(b.source_video_id, { videoId: b.source_video_id, graphic: b.graphic, start_ms: seg.start_ms, end_ms: seg.end_ms, parts: [seg.id] })
  }
  return [...by.values()].sort((a, b) => a.start_ms - b.start_ms)
}

/** A piece of a graphic as the renderer reports it (scenes.html pieceMap): where it is now and how it looks */
export interface GraphicPiece {
  path: string; kind: 'box' | 'text' | 'icon' | 'shape'; text: string; cls: string
  rect: [number, number, number, number]; font_size: number; weight: number; color: string; bg: string; radius: number; w: number; h: number
  /** Its own turn in degrees (edits' rotate); `rect` is where it is unturned */
  rotate?: number
}
/** A change to one piece (scene.data._edits[path]): sizes and moves in px of the 1080-wide frame */
export interface PieceEdit {
  w?: number; h?: number; dx?: number; dy?: number; font_size?: number; weight?: number; letter_spacing?: number; radius?: number
  scale?: number; pad?: number; alpha?: number; color?: string; bg?: string; border?: string; family?: 'head' | 'body' | 'mono'
  italic?: boolean; upper?: boolean; align?: 'left' | 'center' | 'right'; hidden?: boolean; text?: string
  /** Turned round its middle, degrees */
  rotate?: number
}

export const pieceEdits = (g: GraphicLayer | null | undefined): Record<string, PieceEdit> =>
  ((g?.spec?.data as { _edits?: Record<string, PieceEdit> } | undefined)?._edits ?? {})

/** The graphic with one piece changed (`patch` merged; a key set to undefined goes back to the design's own) */
export function withPieceEdit(g: GraphicLayer, path: string, patch: PieceEdit): GraphicLayer {
  if (!/^\d+(\.\d+)*$/.test(path)) return g
  const all = { ...pieceEdits(g) }
  const next: Record<string, unknown> = { ...(all[path] ?? {}), ...patch }
  for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === null) delete next[k]
  if (Object.keys(next).length) all[path] = next as PieceEdit; else delete all[path]
  return { ...g, spec: { ...g.spec, data: { ...(g.spec.data ?? {}), _edits: all } }, edited: true }
}

/** The graphic with one piece (or every piece: no path) back as designed */
export function withoutPieceEdits(g: GraphicLayer, path?: string): GraphicLayer {
  const all = { ...pieceEdits(g) }
  if (path) delete all[path]
  return { ...g, spec: { ...g.spec, data: { ...(g.spec.data ?? {}), _edits: path ? all : {} } }, edited: true }
}

/** A colour the renderer reports ("rgb(…)") as #RRGGBB for a colour picker */
export function hexOf(css: string): string {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css || '')
  return m ? '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase() : (/^#[0-9a-f]{6}$/i.test(css) ? css.toUpperCase() : '#FFFFFF')
}

/**
 * A text piece's words changed: the graphic's own field when the words are one (kept in its data, so the template lays
 * them out as before — a card's value, a title), else set on the piece itself.
 */
export function withPieceText(g: GraphicLayer, piece: Pick<GraphicPiece, 'path' | 'text'>, text: string): GraphicLayer {
  const ed = pieceEdits(g)[piece.path]
  const now = (ed?.text ?? piece.text).trim()
  const field = graphicFields(g.spec).find(f => f.value.trim() === now) ?? null
  return field ? withGraphicText(g, field.path, text) : withPieceEdit(g, piece.path, { text })
}

/** The pieces hidden by hand (shown again from the Graphic panel: hidden ones can't be clicked on the preview) */
export const hiddenPieces = (g: GraphicLayer | null | undefined): string[] =>
  Object.entries(pieceEdits(g)).filter(([, e]) => e?.hidden).map(([p]) => p)
