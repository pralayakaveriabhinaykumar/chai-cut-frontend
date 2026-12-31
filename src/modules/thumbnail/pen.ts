import { fontOf, listFont, scriptOf, type Face } from './fonts'
import type { Change, CoverItem, Custom, Design, Rows, TextField, Texts, ThumbBrand, ThumbPhoto } from './types'

// ── Drawing tools for the covers (styles.ts) ──────────────────────────────────
// Everything is in the 1080 x 1920 cover's own units; `k` is the size it is drawn at (a card, the editor's big
// cover, or the saved picture), so they are all the same drawing. No ctx.filter: Safari doesn't have it.
//
// A style doesn't draw straight away: each call is noted as a step, and finish() draws the steps in order. The steps
// that are things on the cover (the person, a line of words, a sticker…) have an id, so the user's own changes
// (types.ts Custom: moved, sized, turned, recoloured, deleted, in front or behind) and the things they added go in
// without the styles knowing about them.

export const W = 1080, H = 1920
/** Instagram's grid shows the middle 1080 x 1440: text stays inside it */
export const SAFE: [number, number] = [240, 1680]
export type Ctx = CanvasRenderingContext2D
export type Stops = Array<[number, string]>
type Paint = string | Stops
export interface Box { x: number; y: number; w: number; h: number }
export interface Cover {
  photo: ThumbPhoto | null; person: HTMLImageElement | null; bg: HTMLImageElement | null; logo: HTMLImageElement | null; brand: ThumbBrand | null; texts: Texts
  stickers: Map<string, HTMLImageElement>; sticker: string | null
  /** The photos the user added, by storage key */
  photos: Map<string, HTMLImageElement>
  /** The AI's designs ready to draw (design.ts), by their style id */
  designs?: Map<number, DesignLook>
}
/** A design and its pictures: its people (each with where and how big), the first one's blurred place, its frame */
export interface DesignLook { d: Design; people: Array<{ photo: ThumbPhoto; img: HTMLImageElement; side: Design['people'][number]['side']; size: Design['people'][number]['size'] }>; bg: HTMLImageElement | null; frame: HTMLImageElement | null; /** L4: the person drawn again over the big word */ front?: HTMLImageElement | null }
export interface Tone { b?: number; c?: number; s?: number; sepia?: number }
/** A line of words laid out; `id`: the field it is from (a long one is more than one line) */
/** A word of a line with a look of its own (a painted cover's title): where it starts in the line, its colour and edge; `sign`: a cross or tick we draw */
export interface Part { t: string; x: number; w: number; color: string; edge: string | null; sign?: 'cross' | 'tick' }
export interface Line { parts?: Part[]; id: string; t: string; key: boolean; px: number; font: string; w: number; a: number; x: number; y0: number; y: number; y1: number }
export interface RowSet { rows: string[]; key: number; ids?: string[] }
interface LayOpts { f?: Face; px?: number; keyPx?: number; gap?: number; pad?: number; v?: 'top' | 'mid' | 'end'; left?: boolean }
interface TextOpts { /** The words' own edges this thick (px), not by their size */ edgeW?: number; color: Paint; keyColor?: Paint; stroke?: number; strokeColor?: string; depth?: number; box?: string; round?: number; flat?: boolean; mark?: string; line?: string; shadow?: [string, number, number]; /** Leaning by itself, radians: the user's own turn replaces it */ turn?: number; neon?: [string, string] }
interface PersonOpts { /** Someone other than the cover's own photo (a design's second person), and their id on the cover */ photo?: ThumbPhoto; img?: HTMLImageElement; id?: string; tone?: Tone; outline?: string; r?: number; outline2?: [string, number]; glow?: string; cut?: number; clip?: (c: Ctx) => void; span?: [number, number]; floor?: number; paint?: (c: Ctx) => void }

export type ElKind = 'person' | 'text' | 'sticker' | 'ring' | 'arrow' | 'logo' | 'shape' | 'photo'
/** A thing on the cover as drawn: its middle, size (before `s`) and turn, for picking and dragging it */
export interface El { id: string; kind: ElKind; cx: number; cy: number; w: number; h: number; s: number; r: number; z: number; hidden: boolean; item: CoverItem | null; /** A line of words: as drawn (capitals or not) */ text?: string }
interface Step { z: number; run: () => void }

/** A row that is too long for one line of a cover, in two (long words typed by the user) */
export function wrapRow(t: string): string[] {
  const w = t.trim().split(/\s+/).filter(Boolean)
  if (w.join(' ').length <= 20 || w.length < 3) return w.length ? [w.join(' ')] : []
  let at = 1, best = Infinity
  for (let i = 1; i < w.length; i++) { const d = Math.abs(w.slice(0, i).join(' ').length - w.slice(i).join(' ').length); if (d < best) { best = d; at = i } }
  return [...wrapRow(w.slice(0, at).join(' ')), ...wrapRow(w.slice(at).join(' '))]
}
/** Fields as rows, the empty ones left out; `key`: the big one */
export function rowsOf(parts: Array<[id: string, text: string]>, key: string | null): RowSet {
  const rows: string[] = [], ids: string[] = []
  let at = -1
  for (const [id, text] of parts) for (const r of wrapRow(text)) { if (id === key && at < 0) at = rows.length; rows.push(r); ids.push(id) }
  return { rows, key: at, ids }
}
export const rowsList = (r: Rows, ids: [TextField, TextField, TextField] = ['top', 'key', 'bottom']): RowSet => rowsOf([[ids[0], r.top], [ids[1], r.key], [ids[2], r.bottom]], ids[1])

/** Black or white, whichever reads on `hex` */
export const inkOn = (hex: string) => (light(hex) > 0.45 ? '#0d0f0a' : '#ffffff')
export function light(hex: string): number {
  const n = parseInt(hex.slice(1, 7), 16)
  return Number.isFinite(n) ? (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 : 0
}
const around = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y }
}

// Layers are shared between covers: a phone has little memory for canvases
const layers: HTMLCanvasElement[] = []
/**
 * The person as last made ready (placed, faded at the video's edges, its colours changed: the slow part, ~40 ms):
 * dragging something else on the cover redraws it every frame, the same each time. A few kept, for the cover being
 * edited and the cards beside it
 */
const people = new Map<string, HTMLCanvasElement>()
/** A copy of `c` kept under `key` (the oldest let go past a few) */
function keep(key: string, c: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas')
  copy.width = c.width; copy.height = c.height
  copy.getContext('2d')!.drawImage(c, 0, 0)
  people.set(key, copy)
  if (people.size > 8) { const [first] = people; first[1].width = first[1].height = 0; people.delete(first[0]) }
  return copy
}
/** Gives the layers' memory back (the thumbnail window closed) */
export function freeLayers() { for (const l of [...layers, ...people.values()]) l.width = l.height = 0; people.clear() }

export class Pen {
  /** Where the style puts the face (before the user's own changes): the stickers keep off it */
  face: Box | null = null
  private steps: Step[] = []
  private drawing = false
  private zoom = 1
  private found = new Map<string, { kind: ElKind; box: Box; z: number; item: CoverItem | null; turn?: number }>()
  private words = new Map<string, string>()
  constructor(readonly c: Ctx, readonly k: number, readonly o: Cover, private custom: Custom = { o: {}, items: [] }) { c.setTransform(k, 0, 0, k, 0, 0); c.lineJoin = 'round' }

  /** The user's own changes to a line, for a layout made elsewhere (design.ts) */
  changeOf(id: string): Change | undefined { return this.custom.o[id] }

  // ── Steps ──
  /** Part of the background: always there, where the style puts it */
  deco(run: (c: Ctx) => void) {
    if (this.drawing) run(this.c)
    else this.steps.push({ z: this.steps.length * 10, run: () => this.save(run) })
  }
  /** A thing on the cover. The same id twice is one thing in two steps (a line's outline, then its letters) */
  // (`turn`: it leans by itself, round its middle)
  el(id: string, kind: ElKind, box: Box, run: (c: Ctx) => void, own = false, turn = 0) {
    if (this.drawing) { run(this.c); return }
    const z = this.custom.o[id]?.z ?? this.steps.length * 10, was = this.found.get(id)
    this.found.set(id, { kind, box: was ? around([was.box, box]) : box, z: was ? Math.max(was.z, z) : z, item: null, turn })
    if (this.custom.o[id]?.hide) { this.deco(() => {}); return }
    this.steps.push({ z, run: () => this.save(c => { if (!own) this.change(id, c); run(c); this.zoom = 1 }) })
  }
  /** An id not used yet on this cover */
  private free(id: string) { let n = 1, x = id; while (this.found.has(x)) x = `${id}${++n}`; return x }
  /** The user's move, size and turn of `id`, round its middle */
  private change(id: string, c: Ctx) {
    const v = this.custom.o[id], is = this.found.get(id), b = is?.box, turn = v?.r ?? is?.turn ?? 0
    if (!b || (!v && !turn)) return
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2, s = v?.s ?? 1
    c.translate(cx + (v?.dx ?? 0), cy + (v?.dy ?? 0)); c.rotate(turn); c.scale(s, s); c.translate(-cx, -cy)
    if (c === this.c) this.zoom = s
  }
  /** Draws it all; gives back the things on the cover, the front one last */
  finish(): El[] {
    this.custom.items.forEach((it, i) => this.added(it, i))
    this.drawing = true
    this.steps.map((s, i) => ({ ...s, i })).sort((a, b) => a.z - b.z || a.i - b.i).forEach(s => s.run())
    return [...this.found].map(([id, { kind, box: b, z, item, turn }]): El => {
      const v = this.custom.o[id]
      return item ? { id, kind, cx: item.x, cy: item.y, w: b.w, h: b.h, s: 1, r: item.r, z, hidden: false, item }
        : { id, kind, cx: b.x + b.w / 2 + (v?.dx ?? 0), cy: b.y + b.h / 2 + (v?.dy ?? 0), w: b.w, h: b.h, s: v?.s ?? 1, r: v?.r ?? turn ?? 0, z, hidden: !!v?.hide, item: null, text: this.words.get(id) }
    }).sort((a, b) => a.z - b.z)
  }

  // ── The user's own things ──
  private added(it: CoverItem, i: number) {
    const at = (w: number, h: number): Box => ({ x: it.x - w / 2, y: it.y - h / 2, w, h })
    const put = (kind: ElKind, box: Box, draw: (c: Ctx) => void) => {
      const z = it.z ?? 1e5 + i
      this.found.set(it.id, { kind, box, z, item: it })
      this.steps.push({ z, run: () => this.save(c => { c.translate(it.x, it.y); c.rotate(it.r); draw(c) }) })
    }
    const z = it.size, color = it.color ?? '#ffffff'
    if (it.type === 'text') {
      const lines = (it.text || ' ').split('\n').map(t => {
        this.c.font = fontOf(t, it.font ?? 'heavy', z)
        const m = this.c.measureText(t || ' ')
        return { t, w: m.width, a: Math.max(m.actualBoundingBoxAscent, z * .3), d: m.actualBoundingBoxDescent }
      })
      const gap = z * .2, w = Math.max(...lines.map(l => l.w), z * .4), h = lines.reduce((n, l) => n + l.a + l.d, 0) + gap * (lines.length - 1), pad = it.bg ? z * .16 : z * .06
      put('text', at(w + 2 * pad, h + 2 * pad), c => {
        if (it.bg) this.round(-w / 2 - pad * 1.4, -h / 2 - pad, w + pad * 2.8, h + pad * 2, z * .12, it.bg)
        let y = -h / 2
        for (const l of lines) {
          y += l.a
          c.font = fontOf(l.t, it.font ?? 'heavy', z)
          if (it.outline) { c.strokeStyle = it.outline; c.lineWidth = z * .14; c.strokeText(l.t, -l.w / 2, y) }
          c.fillStyle = color; c.fillText(l.t, -l.w / 2, y)
          y += l.d + gap
        }
      })
    } else if (it.type === 'photo') {
      const img = it.key ? this.o.photos.get(it.key) : undefined, w = z, h = it.shape === 'circle' ? z : z * (it.ratio ?? 1)
      put('photo', at(w, h), c => {
        if (!img) return
        if (it.outline) { c.beginPath(); roundRect(c, -w / 2 - 12, -h / 2 - 12, w + 24, h + 24, it.shape === 'circle' ? w : it.shape === 'round' ? w * .08 + 12 : 0); c.fillStyle = it.outline; c.fill() }
        c.beginPath(); roundRect(c, -w / 2, -h / 2, w, h, it.shape === 'circle' ? w : it.shape === 'round' ? w * .08 : 0); c.clip()
        const s = Math.max(w / img.naturalWidth, h / img.naturalHeight), iw = img.naturalWidth * s, ih = img.naturalHeight * s
        c.drawImage(img, -iw / 2, -ih / 2, iw, ih)
      })
    } else if (it.type === 'sticker') put('sticker', at(z, z), () => { if (it.sticker) this.sticker(it.sticker, 0, 0, z) })
    else if (it.type === 'ring') put('ring', at(z, z * .9), () => this.ring(0, 0, z * .46, z * .42, color, Math.max(8, z * .05), { rot: -.12, edge: it.outline ?? null }))
    else put('arrow', at(z, z * .5), () => this.arrow(-z / 2, z * .12, z / 2, 0, -z * .2, color, Math.max(12, z * .1), { edge: it.outline ?? null }))
  }

  private layer(i: number): Ctx {
    const l = (layers[i] ??= document.createElement('canvas'))
    const w = Math.round(W * this.k), h = Math.round(H * this.k)
    if (l.width !== w || l.height !== h) { l.width = w; l.height = h }
    const x = l.getContext('2d', { willReadFrequently: i === 0 })!
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1
    x.clearRect(0, 0, w, h); x.setTransform(this.k, 0, 0, this.k, 0, 0)
    return x
  }
  // (a shadow isn't scaled with the drawing: done here)
  shadow(color: string, blur: number, y = 0, c = this.c, x = 0) { const k = this.k * this.zoom; c.shadowColor = color; c.shadowBlur = blur * k; c.shadowOffsetY = y * k; c.shadowOffsetX = x * k }
  save(f: (c: Ctx) => void) { this.c.save(); f(this.c); this.c.restore() }
  lin(x0: number, y0: number, x1: number, y1: number, s: Stops) { const g = this.c.createLinearGradient(x0, y0, x1, y1); s.forEach(([p, v]) => g.addColorStop(p, v)); return g }
  rad(x: number, y: number, r: number, s: Stops) { const g = this.c.createRadialGradient(x, y, 0, x, y, r); s.forEach(([p, v]) => g.addColorStop(p, v)); return g }
  fill(v: string | CanvasGradient, x = 0, y = 0, w = W, h = H) { this.deco(c => { c.fillStyle = v; c.fillRect(x, y, w, h) }) }
  round(x: number, y: number, w: number, h: number, r: number, v: string) { this.deco(c => { c.beginPath(); roundRect(c, x, y, w, h, r); c.fillStyle = v; c.fill() }) }
  /** Darker towards the bottom, for the words */
  shade(y0: number, y1: number, rgb = '0,0,0', a = 1) { this.fill(this.lin(0, y0, 0, y1, [[0, `rgba(${rgb},0)`], [.6, `rgba(${rgb},${.75 * a})`], [1, `rgba(${rgb},${a})`]]), 0, y0, W, H - y0) }
  rays(x: number, y: number, color: string, n = 30) {
    this.deco(c => {
      c.fillStyle = color
      for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, b = a + Math.PI / n; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 2600 * Math.cos(a), y + 2600 * Math.sin(a)); c.lineTo(x + 2600 * Math.cos(b), y + 2600 * Math.sin(b)); c.fill() }
    })
  }
  /** The blurred place the video is in */
  backdrop(bright = .62, h = H) {
    this.deco(c => {
      this.fill('#20242a', 0, 0, W, h)
      if (this.o.bg) c.drawImage(this.o.bg, -60, -60, W + 120, h + 120)
      this.fill(`rgba(0,0,0,${1 - bright})`, 0, 0, W, h)
    })
  }

  /** The person with the top of their hair at `top` and a head `head` tall, its middle at `cx` */
  person(cx: number, top: number, head: number, o: PersonOpts = {}) {
    const p = o.photo ?? this.o.photo, img = o.img ?? this.o.person, id = o.id ?? 'person'
    if (!p || !img) return
    if (p.scene || !p.head) { this.scene(img, p, top, o); return }
    if (p.soft) { const small = head * .78; top += (head - small) * .55; head = small }
    const [x0, x1] = o.span ?? [0, W], floor = o.floor ?? o.cut ?? 1330
    let s = head / Math.max(1, p.head.chin - p.head.top)
    // Cut off by the video's edge: bigger, so that edge stays outside the cover (to a point; then it fades)
    const need = Math.max(s, p.touch?.l ? (cx - x0) / Math.max(1, p.head.cx) : 0, p.touch?.r ? (x1 - cx) / Math.max(1, p.w - p.head.cx) : 0,
      p.touch?.b ? (floor - top) / Math.max(1, p.h - p.head.top) : 0)
    s = Math.min(need, s * (p.soft ? 1.15 : 1.4))
    // A group: in the middle, all of it across the cover
    if (p.group) { cx = (x0 + x1) / 2; s = Math.min(s, (x1 - x0) * .98 / Math.max(1, p.w)) }
    // …growing more upwards than down: the chin stays off the words
    const tall = s * (p.head.chin - p.head.top)
    top = Math.max(Math.min(top, 180), top - (tall - head) * .5)
    // Hair above the picture's edge in the video: a flat top would show
    if (p.head.top < 3) top = Math.min(top, 0)
    const x = cx - p.head.cx * s, y = top - p.head.top * s, w = p.w * s, h = p.h * s
    this.face = { x: cx - tall * .4, y: top, w: tall * .8, h: tall }
    // What can be picked and dragged: the person down to where the words start
    const bx = Math.max(x0, x), bw = Math.min(x1, x + w) - bx
    this.el(id, 'person', { x: bx, y: top - 20, w: bw, h: Math.min(y + h, floor + 100) - top + 20 }, c => {
      const L = this.layer(0), v = this.custom.o[id], moved = !!v && (!!v.dx || !!v.dy || !!v.r || (v.s ?? 1) !== 1)
      const key = JSON.stringify([img.src, x, y, w, h, o.tone, o.cut, String(o.paint ?? ''), v, this.k, L.canvas.width, x0, x1, floor])
      const kept = people.get(key)
      if (kept) { L.save(); L.setTransform(1, 0, 0, 1, 0, 0); L.drawImage(kept, 0, 0); L.restore() } else {
      L.save()
      // (moved in the layer, not on the cover: the part that was outside the cover comes in, and the style's
      // own circle or ground line stays where it is)
      this.change(id, L)
      L.drawImage(img, x, y, w, h)
      L.globalCompositeOperation = 'destination-out'
      const fade = (on: boolean | undefined, a: number, b: number, upright = false) => {
        if (!on) return
        const g = upright ? L.createLinearGradient(0, a, 0, b) : L.createLinearGradient(a, 0, b, 0)
        g.addColorStop(0, '#000'); g.addColorStop(1, '#0000'); L.fillStyle = g; L.fillRect(-9999, -9999, 19998, 19998)
      }
      fade(p.touch?.l && (moved || x > x0 + 2), x, x + 70)
      fade(p.touch?.r && (moved || x + w < x1 - 2), x + w, x + w - 70)
      fade(p.touch?.b && (moved || y + h < floor), y + h, y + h - 120, true)
      // (head and shoulders only, someone standing behind others: faded out under their shoulders)
      if (p.bust) { const chin = y + p.head!.chin * s, hd = (p.head!.chin - p.head!.top) * s; fade(true, chin + hd * 1.6, chin + hd * .9, true) }
      L.restore()
      this.adjust(L, o.tone ?? { b: 1.07, c: 1.07, s: 1.1 })
      if (o.cut) L.clearRect(0, o.cut, W, H)
      if (o.paint) { L.globalCompositeOperation = 'source-atop'; o.paint(L) }
      keep(key, L.canvas)
      }
      if (o.clip) { c.beginPath(); o.clip(c); c.clip() }
      if (o.outline2) this.put(this.around(L, ...o.outline2, key))
      if (o.outline) this.save(() => { this.shadow('rgba(0,0,0,.6)', 34, 14); this.put(this.around(L, o.outline!, o.r ?? 13, key)) })
      if (o.glow) this.save(() => { const g = this.around(L, o.glow!, 4, key); for (const b of [60, 26]) { this.shadow(o.glow!, b); this.put(g) } })
      this.put(L.canvas)
    }, true)
  }
  private put(l: HTMLCanvasElement) { this.c.drawImage(l, 0, 0, W, H) }
  /** The layer's outline, `r` thick, in one colour. `key`: the person's (people): kept, as the person is */
  private around(L: Ctx, color: string, r: number, key?: string): HTMLCanvasElement {
    const id = key && `${key}|${color}|${r}`, kept = id && people.get(id)
    if (kept) return kept
    const flat = this.layer(1), out = this.layer(2)
    flat.drawImage(L.canvas, 0, 0, W, H)
    flat.globalCompositeOperation = 'source-in'; flat.fillStyle = color; flat.fillRect(0, 0, W, H)
    for (let i = 0; i < 32; i++) { const a = i / 32 * 2 * Math.PI; out.drawImage(flat.canvas, r * Math.cos(a), r * Math.sin(a), W, H) }
    if (!id) return out.canvas
    return keep(id, out.canvas)
  }
  /** Nobody in the clip: its frame as a framed picture where the person would be */
  private scene(img: HTMLImageElement, p: ThumbPhoto, top: number, o: PersonOpts) {
    const y = Math.max(250, top), h = Math.max(420, Math.min(680, (o.cut ?? 1010) - y - 40)), w = 900, x = (W - w) / 2
    const s = Math.max(w / p.w, h / p.h)
    this.el(o.id ?? 'person', 'photo', { x: x - 12, y: y - 12, w: w + 24, h: h + 24 }, c => {
      this.save(() => { this.shadow('rgba(0,0,0,.6)', 34, 14); this.round(x - 12, y - 12, w + 24, h + 24, 44, '#fff') })
      c.beginPath(); roundRect(c, x, y, w, h, 34); c.clip(); c.drawImage(img, x + (w - p.w * s) / 2, y + (h - p.h * s) / 2, p.w * s, p.h * s)
    })
  }
  /** Brightness, contrast, colour, sepia on a layer's pixels (as CSS filters count them) */
  private adjust(L: Ctx, { b = 1, c = 1, s = 1, sepia = 0 }: Tone) {
    const { width, height } = L.canvas
    const d = L.getImageData(0, 0, width, height), p = d.data
    for (let i = 0; i < p.length; i += 4) {
      if (!p[i + 3]) continue
      let r = p[i], g = p[i + 1], u = p[i + 2]
      const y = .2126 * r + .7152 * g + .0722 * u
      r = y + (r - y) * s; g = y + (g - y) * s; u = y + (u - y) * s
      if (sepia) { r += (y * 1.2 - r) * sepia; g += (y * 1.05 - g) * sepia; u += (y * .82 - u) * sepia }
      p[i] = (r * b - 128) * c + 128; p[i + 1] = (g * b - 128) * c + 128; p[i + 2] = (u * b - 128) * c + 128
    }
    L.putImageData(d, 0, 0)
  }

  /** Rows laid out by the real size of their letters, made smaller until they fit the box */
  lay({ rows, key, ids }: RowSet, b: Box, o: LayOpts = {}): Line[] {
    const c = this.c, f = o.f ?? 'heavy', gap = o.gap ?? 42, pad = o.pad ?? 0
    if (!rows.length) return []
    let out: Line[] = [], tall = 0
    for (let z = 1; z > .12; z *= .95) {
      out = rows.map((raw, i) => {
        // (a line's own font and letters, the user's: else the style's)
        const ch = this.custom.o[ids?.[i] ?? ''], fam = listFont(ch?.font)?.name, face = (fam ? f : ch?.font as Face | undefined) ?? f
        const isKey = i === key, en = scriptOf(raw) === 'en'
        const t = ch?.caps === 'upper' ? raw.toUpperCase() : ch?.caps === 'lower' ? raw.toLowerCase() : ch?.caps === 'as' ? raw : en && face === 'heavy' && !fam ? raw.toUpperCase() : raw
        // (English letters are taller than Telugu's and so on at the same size)
        let px = (isKey ? o.keyPx ?? 300 : o.px ?? 210) * z * (en ? .88 : 1)
        c.font = fontOf(t, face, px, fam)
        const room = b.w - (isKey ? 2 * pad : 0), wide = c.measureText(t).width
        if (wide > room) { px = px * room / wide; c.font = fontOf(t, face, px, fam) }
        const m = c.measureText(t)
        return { id: ids?.[i] ?? 'text', t, key: isKey, px, font: c.font, w: m.width, a: m.actualBoundingBoxAscent, x: 0, y0: 0, y: 0, y1: m.actualBoundingBoxDescent }
      })
      tall = out.reduce((n, r) => n + r.a + r.y1 + (r.key ? 2 * pad : 0), 0) + gap * Math.min(1, z * 1.3) * (out.length - 1)
      if (tall <= b.h) break
    }
    const g = out.length > 1 ? (tall - out.reduce((n, r) => n + r.a + r.y1 + (r.key ? 2 * pad : 0), 0)) / (out.length - 1) : 0
    let y = b.y + (o.v === 'top' ? 0 : o.v === 'mid' ? (b.h - tall) / 2 : b.h - tall)
    for (const r of out) {
      const p = r.key ? pad : 0, down = r.y1
      r.x = o.left ? b.x + p : b.x + (b.w - r.w) / 2
      r.y0 = y + p; r.y = r.y0 + r.a; r.y1 = r.y + down
      y = r.y1 + p + g
    }
    return out
  }
  /** The lines drawn: every outline first, so none covers the line beside it. Each field is a thing of its own */
  text(R: Line[], o: TextOpts): Line[] {
    const ids = [...new Set(R.map(r => r.id))]
    for (const id of ids) this.words.set(id, R.filter(r => r.id === id).map(r => r.t).join(' '))
    const each = (draw: (c: Ctx, r: Line) => void) => ids.forEach(id => {
      const mine = R.filter(r => r.id === id)
      this.el(id, 'text', around(mine.map(r => (r.key && o.box ? { x: r.x - 34, y: r.y0 - 30, w: r.w + 68, h: r.y1 - r.y0 + 60 } : { x: r.x - 10, y: r.y0 - 10, w: r.w + 20, h: r.y1 - r.y0 + 20 }))), c => mine.forEach(r => draw(c, r)), false, o.turn)
    })
    // (the outlines: the style's, a line's own (another colour, thickness, or none))
    if (o.stroke || R.some(r => r.parts?.some(p => p.edge)) || ids.some(id => this.custom.o[id]?.outline || this.custom.o[id]?.outlineW)) each((c, r) => {
      const ch = this.custom.o[r.id], color = ch?.outline === null ? null : ch?.outline ?? (o.stroke ? o.strokeColor ?? '#000' : ch?.outlineW ? '#000' : null)
      const w = ch?.outlineW ?? o.stroke ?? 18
      // (each word its own edge, thick as its letters are big; the user's outline is for all of them)
      if (r.parts) {
        const wide = ch?.outlineW ?? o.edgeW ?? r.px * .15
        if (ch?.alpha) c.globalAlpha = ch.alpha
        c.font = r.font
        for (const p of r.parts) {
          const edge = ch?.outline === null ? null : ch?.outline ?? p.edge ?? (ch?.outlineW ? '#000000' : null)
          if (!edge || !wide || p.sign) continue
          c.strokeStyle = edge; c.lineWidth = wide
          for (let i = 0; i <= (ch?.outlineW === undefined && !o.edgeW ? r.px * .05 : 0); i += 3) c.strokeText(p.t, r.x + p.x, r.y + i)
        }
        return
      }
      if (!color || !w || (r.key && o.box && !ch?.outline)) return
      if (ch?.alpha) c.globalAlpha = ch.alpha
      c.font = r.font; c.strokeStyle = color; c.lineWidth = w
      for (let i = 0; i <= (o.stroke && ch?.outlineW === undefined ? o.depth ?? 0 : 0); i += 3) c.strokeText(r.t, r.x, r.y + i)
    })
    each((_c, r) => this.save(c => {
      const ch = this.custom.o[r.id]
      if (ch?.alpha) c.globalAlpha = ch.alpha
      c.font = r.font
      if (ch?.bg) this.round(r.x - 30, r.y0 - 24, r.w + 60, r.y1 - r.y0 + 48, 20, ch.bg)
      if (r.key && o.box) this.save(() => { if (!o.flat) this.shadow('rgba(0,0,0,.5)', 0, 12); this.round(r.x - 34, r.y0 - 30, r.w + 68, r.y1 - r.y0 + 60, o.round ?? 20, o.box!) })
      if (r.key && o.mark) { c.fillStyle = o.mark; c.beginPath(); c.moveTo(r.x - 26, r.y0 + r.a * .34); c.lineTo(r.x + r.w + 30, r.y0 + r.a * .22); c.lineTo(r.x + r.w + 16, r.y + 14); c.lineTo(r.x - 16, r.y + 24); c.fill() }
      const sh = ch?.shadow
      if (sh === 'soft') this.shadow(ch!.shadowColor ?? 'rgba(0,0,0,.85)', 34, 10)
      else if (sh === 'hard') this.shadow(ch!.shadowColor ?? '#000', 0, 14, c, 12)
      else if (!sh && o.shadow) this.shadow(...o.shadow)
      if (o.neon && sh !== 'none') { const g = o.neon[r.key ? 1 : 0]; c.strokeStyle = g; c.lineWidth = 9; for (const b of [70, 34, 14]) { this.shadow(g, b); c.strokeText(r.t, r.x, r.y) } this.shadow('transparent', 0) }
      const def = r.key ? o.keyColor ?? o.color : o.color
      const v: Paint = ch?.color2 ? [[0, ch.color ?? (Array.isArray(def) ? def[0][1] : def)], [1, ch.color2]] : ch?.color ?? def
      c.fillStyle = Array.isArray(v) ? this.lin(0, r.y0, 0, r.y1, v) : v
      const letters = () => {
        if (!r.parts) { c.fillText(r.t, r.x, r.y); return }
        for (const p of r.parts) {
          if (p.sign) { drawSign(c, p.sign, r.x + p.x, r.y - r.a, p.w); continue }
          if (!ch?.color && !ch?.color2) c.fillStyle = p.color
          c.fillText(p.t, r.x + p.x, r.y)
        }
      }
      if (sh === 'glow') { for (const b of [64, 28]) { this.shadow(ch!.shadowColor ?? '#c8ff00', b); letters() } this.shadow('transparent', 0) }
      letters()
      if (r.key && o.line) { this.shadow('transparent', 0); c.strokeStyle = o.line; c.lineWidth = 15; c.lineCap = 'round'; c.beginPath(); c.moveTo(r.x, r.y1 + 20); c.quadraticCurveTo(r.x + r.w * .5, r.y1 + 4, r.x + r.w, r.y1 + 16); c.stroke() }
    }))
    return R
  }
  /** A small label in a box, as big as fits */
  label(id: TextField, b: Box, color: string, f: Face = 'sans', px = 90) { const t = this.o.texts[id].trim(); if (t) this.text(this.lay({ rows: [t], key: -1, ids: [id] }, b, { f, px, v: 'mid' }), { color: this.custom.o[id]?.color ?? color }) }

  sticker(name: string, x: number, y: number, s: number, rot = 0, o: { white?: boolean; glow?: string } = {}, id = `sticker-${name}`) {
    const img = this.o.stickers.get(name)
    if (!img) return
    this.el(this.drawing ? id : this.free(id), 'sticker', { x: x - s / 2, y: y - s / 2, w: s, h: s }, () => this.save(c => {
      c.translate(x, y); c.rotate(rot)
      if (o.white) {
        const flat = this.layer(1)
        flat.drawImage(img, 30, 30, s, s); flat.globalCompositeOperation = 'source-in'; flat.fillStyle = '#fff'; flat.fillRect(0, 0, s + 60, s + 60)
        const q = (s + 60) * this.k
        for (let i = 0; i < 32; i++) c.drawImage(flat.canvas, 0, 0, q, q, -s / 2 - 30 + 9 * Math.cos(i / 5.09), -s / 2 - 30 + 9 * Math.sin(i / 5.09), s + 60, s + 60)
      }
      this.shadow(o.glow ?? 'rgba(0,0,0,.6)', o.glow ? 40 : 22, o.glow ? 0 : 12)
      c.drawImage(img, -s / 2, -s / 2, s, s)
    }))
  }
  /** The clip's object with a hand-drawn circle round it and an arrow to it, kept off the face */
  object(x: number, y: number, s: number, o: { rot?: number; white?: boolean; glow?: string; ring?: string | null; ringW?: number; edge?: string | null; arrow?: [x: number, y: number, bend: number] | null; color?: string; arrowW?: number } = {}) {
    if (!this.o.sticker) return
    const right = x > W / 2, f = this.face
    if (f && y + s * .7 > f.y && y - s * .7 < f.y + f.h) {
      const over = right ? f.x + f.w - (x - s * .7) : x + s * .7 - f.x
      if (over > 0) { s *= Math.max(.68, 1 - over / (s * 1.4)); x = right ? Math.min(W - s * .72 - 8, Math.max(x, f.x + f.w + s * .7)) : Math.max(s * .72 + 8, Math.min(x, f.x - s * .7)) }
    }
    this.sticker(this.o.sticker, x, y, s, o.rot ?? -.2, { white: o.white, glow: o.glow }, 'sticker')
    const ring = o.ring === undefined ? '#ff1c1c' : o.ring
    if (ring) this.ring(x, y, s * .71, s * .66, ring, o.ringW ?? 17, { edge: o.edge, glow: o.glow })
    if (o.arrow) { const a = Math.atan2(o.arrow[1] - y, o.arrow[0] - x); this.arrow(o.arrow[0], o.arrow[1], x + s * .82 * Math.cos(a), y + s * .82 * Math.sin(a), o.arrow[2], o.color ?? ring ?? '#ff1c1c', o.arrowW ?? 26, { edge: o.edge, glow: o.glow }) }
  }
  /** Not quite closed, the ends crossing */
  ring(x: number, y: number, rx: number, ry: number, color = '#ff1c1c', w = 17, o: { edge?: string | null; glow?: string; rot?: number } = {}) {
    // (a circle the user added has its own colour)
    const id = this.drawing ? '' : this.free('ring')
    this.el(id, 'ring', { x: x - rx - w, y: y - ry - w, w: 2 * (rx + w), h: 2 * (ry + w) }, () => this.save(c => {
      const path = () => { c.beginPath(); for (let i = 0; i <= 74; i++) { const a = -2 + i / 70 * 2 * Math.PI, q = 1 + .045 * Math.sin(a * 1.5 + 1) + i * .0007; c[i ? 'lineTo' : 'moveTo'](rx * q * Math.cos(a), ry * q * Math.sin(a)) } }
      c.translate(x, y); c.rotate(o.rot ?? -.12); c.lineCap = 'round'
      if (o.edge !== null) { path(); c.strokeStyle = o.edge ?? '#000'; c.lineWidth = w + 9; c.stroke() }
      if (o.glow) this.shadow(o.glow, 34)
      path(); c.strokeStyle = this.custom.o[id]?.color ?? color; c.lineWidth = w; c.stroke()
    }))
  }
  /** Curved, thin tail to thick neck, from (x0, y0) to its tip (x1, y1) */
  arrow(x0: number, y0: number, x1: number, y1: number, bend: number, color: string, w = 26, o: { edge?: string | null; glow?: string } = {}) {
    const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1, mx = (x0 + x1) / 2 - dy / l * bend, my = (y0 + y1) / 2 + dx / l * bend
    const ta = Math.atan2(y1 - my, x1 - mx), hl = w * 2.5, ex = x1 - hl * .8 * Math.cos(ta), ey = y1 - hl * .8 * Math.sin(ta)
    const A: Array<[number, number]> = [], B: Array<[number, number]> = []
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, u = 1 - t, x = u * u * x0 + 2 * u * t * mx + t * t * ex, y = u * u * y0 + 2 * u * t * my + t * t * ey
      const a = Math.atan2(2 * u * (my - y0) + 2 * t * (ey - my), 2 * u * (mx - x0) + 2 * t * (ex - mx)), h = w * (.28 + .27 * t)
      A.push([x - h * Math.sin(a), y + h * Math.cos(a)]); B.unshift([x + h * Math.sin(a), y - h * Math.cos(a)])
    }
    const side = (s: number): [number, number] => [x1 - hl * Math.cos(ta) - s * hl * .62 * Math.sin(ta), y1 - hl * Math.sin(ta) + s * hl * .62 * Math.cos(ta)]
    const shape = [...A, side(1), [x1, y1] as [number, number], side(-1), ...B], id = this.drawing ? '' : this.free('arrow')
    this.el(id, 'arrow', around(shape.map(([x, y]) => ({ x: x - 10, y: y - 10, w: 20, h: 20 }))), () => this.save(c => {
      c.beginPath(); shape.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](...p)); c.closePath()
      if (o.edge !== null) { c.strokeStyle = o.edge ?? '#000'; c.lineWidth = 12; c.stroke() }
      if (o.glow) this.shadow(o.glow, 30)
      c.fillStyle = this.custom.o[id]?.color ?? color; c.fill()
    }))
  }
  /** The brand's logo on a white plate, at the top left (or right) */
  logo(right = false, y = 250) {
    const img = this.o.logo
    if (!img?.naturalWidth) return
    const s = Math.min(170 / img.naturalWidth, 96 / img.naturalHeight), w = img.naturalWidth * s, h = img.naturalHeight * s, x = right ? W - 50 - w - 36 : 50
    this.el('logo', 'logo', { x, y, w: w + 36, h: h + 28 }, c => {
      this.save(() => { this.shadow('rgba(0,0,0,.35)', 18, 6); this.round(x, y, w + 36, h + 28, 24, '#fff') })
      c.drawImage(img, x + 18, y + 14, w, h)
    })
  }
}

/** A red cross or a green tick in a white-edged square, `s` wide: ours, not a phone's emoji (each phone draws its own) */
function drawSign(c: Ctx, sign: 'cross' | 'tick', x: number, y: number, s: number) {
  c.save()
  c.translate(x, y); c.lineCap = 'round'; c.lineJoin = 'round'
  const path = () => {
    c.beginPath()
    if (sign === 'cross') { c.moveTo(s * .2, s * .2); c.lineTo(s * .8, s * .8); c.moveTo(s * .8, s * .2); c.lineTo(s * .2, s * .8) } else { c.moveTo(s * .14, s * .55); c.lineTo(s * .4, s * .8); c.lineTo(s * .86, s * .2) }
  }
  path(); c.strokeStyle = '#ffffff'; c.lineWidth = s * .36; c.stroke()
  c.shadowColor = 'transparent'
  path(); c.strokeStyle = sign === 'cross' ? '#e8121d' : '#17a84b'; c.lineWidth = s * .22; c.stroke()
  c.restore()
}

/** (roundRect is missing in iPhones before iOS 16) */
export function roundRect(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath()
}
