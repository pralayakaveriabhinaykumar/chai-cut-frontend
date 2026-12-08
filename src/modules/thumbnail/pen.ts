import { fontOf, scriptOf, type Face } from './fonts'
import type { Rows, Texts, ThumbBrand, ThumbPhoto } from './types'

// ── Drawing tools for the covers (styles.ts) ──────────────────────────────────
// Everything is in the 1080 x 1920 cover's own units; `k` is the size it is drawn at (a card, or the saved
// picture), so the card and the download are the same drawing. No ctx.filter: Safari doesn't have it.

export const W = 1080, H = 1920
/** Instagram's grid shows the middle 1080 x 1440: text stays inside it */
export const SAFE: [number, number] = [240, 1680]
export type Ctx = CanvasRenderingContext2D
export type Stops = Array<[number, string]>
type Paint = string | Stops
export interface Box { x: number; y: number; w: number; h: number }
export interface Cover { photo: ThumbPhoto | null; person: HTMLImageElement | null; bg: HTMLImageElement | null; logo: HTMLImageElement | null; brand: ThumbBrand | null; texts: Texts; stickers: Map<string, HTMLImageElement>; sticker: string | null }
export interface Tone { b?: number; c?: number; s?: number; sepia?: number }
export interface Line { t: string; key: boolean; px: number; font: string; w: number; a: number; x: number; y0: number; y: number; y1: number }
interface LayOpts { f?: Face; px?: number; keyPx?: number; gap?: number; pad?: number; v?: 'top' | 'mid' | 'end'; left?: boolean; key?: number }
interface TextOpts { color: Paint; keyColor?: Paint; stroke?: number; strokeColor?: string; depth?: number; box?: string; round?: number; flat?: boolean; mark?: string; line?: string; shadow?: [string, number, number]; neon?: [string, string] }
interface PersonOpts { tone?: Tone; outline?: string; r?: number; outline2?: [string, number]; glow?: string; cut?: number; clip?: (c: Ctx) => void; span?: [number, number]; floor?: number; paint?: (c: Ctx) => void }

/** A row that is too long for one line of a cover, in two (a clip's whole title used as its words) */
export function wrapRow(t: string): string[] {
  const w = t.trim().split(/\s+/).filter(Boolean)
  if (w.join(' ').length <= 20 || w.length < 3) return w.length ? [w.join(' ')] : []
  let at = 1, best = Infinity
  for (let i = 1; i < w.length; i++) { const d = Math.abs(w.slice(0, i).join(' ').length - w.slice(i).join(' ').length); if (d < best) { best = d; at = i } }
  return [...wrapRow(w.slice(0, at).join(' ')), ...wrapRow(w.slice(at).join(' '))]
}
/** The rows that have words, and which is the key one */
export function rowsList(r: Rows): { rows: string[]; key: number } {
  const top = wrapRow(r.top), key = wrapRow(r.key), bottom = wrapRow(r.bottom)
  return { rows: [...top, ...key, ...bottom], key: key.length ? top.length : -1 }
}
/** Black or white, whichever reads on `hex` */
export const inkOn = (hex: string) => (light(hex) > 0.45 ? '#0d0f0a' : '#ffffff')
export function light(hex: string): number {
  const n = parseInt(hex.slice(1, 7), 16)
  return Number.isFinite(n) ? (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 : 0
}

// Layers are shared between covers: a phone has little memory for canvases
const layers: HTMLCanvasElement[] = []
/** Gives the layers' memory back (the thumbnail window closed) */
export function freeLayers() { for (const l of layers) l.width = l.height = 0 }

export class Pen {
  /** Where the face is on the cover, once drawn */
  face: Box | null = null
  constructor(readonly c: Ctx, readonly k: number, readonly o: Cover) { c.setTransform(k, 0, 0, k, 0, 0); c.lineJoin = 'round' }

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
  shadow(color: string, blur: number, y = 0, c = this.c) { c.shadowColor = color; c.shadowBlur = blur * this.k; c.shadowOffsetY = y * this.k }
  save(f: (c: Ctx) => void) { this.c.save(); f(this.c); this.c.restore() }
  lin(x0: number, y0: number, x1: number, y1: number, s: Stops) { const g = this.c.createLinearGradient(x0, y0, x1, y1); s.forEach(([p, v]) => g.addColorStop(p, v)); return g }
  rad(x: number, y: number, r: number, s: Stops) { const g = this.c.createRadialGradient(x, y, 0, x, y, r); s.forEach(([p, v]) => g.addColorStop(p, v)); return g }
  fill(v: string | CanvasGradient, x = 0, y = 0, w = W, h = H) { this.c.fillStyle = v; this.c.fillRect(x, y, w, h) }
  round(x: number, y: number, w: number, h: number, r: number, v: string) { this.c.beginPath(); roundRect(this.c, x, y, w, h, r); this.c.fillStyle = v; this.c.fill() }
  /** Darker towards the bottom, for the words */
  shade(y0: number, y1: number, rgb = '0,0,0', a = 1) { this.fill(this.lin(0, y0, 0, y1, [[0, `rgba(${rgb},0)`], [.6, `rgba(${rgb},${.75 * a})`], [1, `rgba(${rgb},${a})`]]), 0, y0, W, H - y0) }
  rays(x: number, y: number, color: string, n = 30) {
    const c = this.c
    c.fillStyle = color
    for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, b = a + Math.PI / n; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 2600 * Math.cos(a), y + 2600 * Math.sin(a)); c.lineTo(x + 2600 * Math.cos(b), y + 2600 * Math.sin(b)); c.fill() }
  }
  /** The blurred place the video is in */
  backdrop(bright = .62, h = H) {
    this.fill('#20242a', 0, 0, W, h)
    if (this.o.bg) this.c.drawImage(this.o.bg, -60, -60, W + 120, h + 120)
    this.fill(`rgba(0,0,0,${1 - bright})`, 0, 0, W, h)
  }

  /** The person with the top of their hair at `top` and a head `head` tall, its middle at `cx` */
  person(cx: number, top: number, head: number, o: PersonOpts = {}) {
    const p = this.o.photo, img = this.o.person
    if (!p || !img) return
    if (p.scene || !p.head) { this.scene(img, p, top, o); return }
    if (p.soft) { const small = head * .78; top += (head - small) * .55; head = small }
    const [x0, x1] = o.span ?? [0, W]
    let s = head / Math.max(1, p.head.chin - p.head.top)
    // Cut off by the video's edge: bigger, so that edge stays outside the cover (to a point; then it fades)
    const need = Math.max(s, p.touch?.l ? (cx - x0) / Math.max(1, p.head.cx) : 0, p.touch?.r ? (x1 - cx) / Math.max(1, p.w - p.head.cx) : 0,
      p.touch?.b ? ((o.floor ?? o.cut ?? 1330) - top) / Math.max(1, p.h - p.head.top) : 0)
    s = Math.min(need, s * (p.soft ? 1.15 : 1.4))
    // …growing more upwards than down: the chin stays off the words
    const tall = s * (p.head.chin - p.head.top)
    top = Math.max(Math.min(top, 180), top - (tall - head) * .5)
    // Hair above the picture's edge in the video: a flat top would show
    if (p.head.top < 3) top = Math.min(top, 0)
    const L = this.layer(0), x = cx - p.head.cx * s, y = top - p.head.top * s, w = p.w * s, h = p.h * s
    L.drawImage(img, x, y, w, h)
    this.adjust(L, o.tone ?? { b: 1.07, c: 1.07, s: 1.1 })
    L.globalCompositeOperation = 'destination-out'
    const fade = (on: boolean | undefined, a: number, b: number, upright = false) => {
      if (!on) return
      const g = upright ? L.createLinearGradient(0, a, 0, b) : L.createLinearGradient(a, 0, b, 0)
      g.addColorStop(0, '#000'); g.addColorStop(1, '#0000'); L.fillStyle = g; L.fillRect(0, 0, W, H)
    }
    fade(p.touch?.l && x > x0 + 2, x, x + 70)
    fade(p.touch?.r && x + w < x1 - 2, x + w, x + w - 70)
    fade(p.touch?.b && y + h < (o.floor ?? o.cut ?? 1330), y + h, y + h - 120, true)
    if (o.cut) { L.fillStyle = '#000'; L.fillRect(0, o.cut, W, H) }
    if (o.paint) { L.globalCompositeOperation = 'source-atop'; o.paint(L) }
    this.face = { x: cx - tall * .4, y: top, w: tall * .8, h: tall }
    this.save(c => {
      if (o.clip) { c.beginPath(); o.clip(c); c.clip() }
      if (o.outline2) this.put(this.around(L, ...o.outline2))
      if (o.outline) this.save(() => { this.shadow('rgba(0,0,0,.6)', 34, 14); this.put(this.around(L, o.outline!, o.r ?? 13)) })
      if (o.glow) this.save(() => { const g = this.around(L, o.glow!, 4); for (const b of [60, 26]) { this.shadow(o.glow!, b); this.put(g) } })
      this.put(L.canvas)
    })
  }
  private put(l: HTMLCanvasElement) { this.c.drawImage(l, 0, 0, W, H) }
  /** The layer's outline, `r` thick, in one colour */
  private around(L: Ctx, color: string, r: number): HTMLCanvasElement {
    const flat = this.layer(1), out = this.layer(2)
    flat.drawImage(L.canvas, 0, 0, W, H)
    flat.globalCompositeOperation = 'source-in'; flat.fillStyle = color; flat.fillRect(0, 0, W, H)
    for (let i = 0; i < 32; i++) { const a = i / 32 * 2 * Math.PI; out.drawImage(flat.canvas, r * Math.cos(a), r * Math.sin(a), W, H) }
    return out.canvas
  }
  /** Nobody in the clip: its frame as a framed picture where the person would be */
  private scene(img: HTMLImageElement, p: ThumbPhoto, top: number, o: PersonOpts) {
    const y = Math.max(250, top), h = Math.max(420, Math.min(680, (o.cut ?? 1010) - y - 40)), w = 900, x = (W - w) / 2
    const s = Math.max(w / p.w, h / p.h)
    this.save(c => {
      this.shadow('rgba(0,0,0,.6)', 34, 14)
      this.round(x - 12, y - 12, w + 24, h + 24, 44, '#fff')
    })
    this.save(c => { c.beginPath(); roundRect(c, x, y, w, h, 34); c.clip(); c.drawImage(img, x + (w - p.w * s) / 2, y + (h - p.h * s) / 2, p.w * s, p.h * s) })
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
  lay({ rows, key }: { rows: string[]; key: number }, b: Box, o: LayOpts = {}): Line[] {
    const c = this.c, f = o.f ?? 'heavy', gap = o.gap ?? 42, pad = o.pad ?? 0
    if (!rows.length) return []
    let out: Line[] = [], tall = 0
    for (let z = 1; z > .12; z *= .95) {
      out = rows.map((raw, i) => {
        const isKey = i === key, en = scriptOf(raw) === 'en'
        const t = en && f === 'heavy' ? raw.toUpperCase() : raw
        // (English letters are taller than Telugu's and so on at the same size)
        let px = (isKey ? o.keyPx ?? 300 : o.px ?? 210) * z * (en ? .88 : 1)
        c.font = fontOf(t, f, px)
        const room = b.w - (isKey ? 2 * pad : 0), wide = c.measureText(t).width
        if (wide > room) { px = px * room / wide; c.font = fontOf(t, f, px) }
        const m = c.measureText(t)
        return { t, key: isKey, px, font: c.font, w: m.width, a: m.actualBoundingBoxAscent, x: 0, y0: 0, y: 0, y1: m.actualBoundingBoxDescent }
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
  text(R: Line[], o: TextOpts): Line[] {
    const c = this.c
    if (o.stroke) for (const r of R) {
      if (r.key && o.box) continue
      c.font = r.font; c.strokeStyle = o.strokeColor ?? '#000'; c.lineWidth = o.stroke
      for (let i = 0; i <= (o.depth ?? 0); i += 3) c.strokeText(r.t, r.x, r.y + i)
    }
    for (const r of R) this.save(() => {
      c.font = r.font
      if (r.key && o.box) this.save(() => { if (!o.flat) this.shadow('rgba(0,0,0,.5)', 0, 12); this.round(r.x - 34, r.y0 - 30, r.w + 68, r.y1 - r.y0 + 60, o.round ?? 20, o.box!) })
      if (r.key && o.mark) { c.fillStyle = o.mark; c.beginPath(); c.moveTo(r.x - 26, r.y0 + r.a * .34); c.lineTo(r.x + r.w + 30, r.y0 + r.a * .22); c.lineTo(r.x + r.w + 16, r.y + 14); c.lineTo(r.x - 16, r.y + 24); c.fill() }
      if (o.shadow) this.shadow(...o.shadow)
      if (o.neon) { const g = o.neon[r.key ? 1 : 0]; c.strokeStyle = g; c.lineWidth = 9; for (const b of [70, 34, 14]) { this.shadow(g, b); c.strokeText(r.t, r.x, r.y) } this.shadow('transparent', 0) }
      const v = r.key ? o.keyColor ?? o.color : o.color
      c.fillStyle = Array.isArray(v) ? this.lin(0, r.y0, 0, r.y1, v) : v
      c.fillText(r.t, r.x, r.y)
      if (r.key && o.line) { this.shadow('transparent', 0); c.strokeStyle = o.line; c.lineWidth = 15; c.lineCap = 'round'; c.beginPath(); c.moveTo(r.x, r.y1 + 20); c.quadraticCurveTo(r.x + r.w * .5, r.y1 + 4, r.x + r.w, r.y1 + 16); c.stroke() }
    })
    return R
  }
  /** A small label in a box, as big as fits */
  label(t: string, b: Box, color: string, f: Face = 'sans', px = 90) { if (t.trim()) this.text(this.lay({ rows: [t.trim()], key: -1 }, b, { f, px, v: 'mid' }), { color }) }

  sticker(name: string, x: number, y: number, s: number, rot = 0, o: { white?: boolean; glow?: string } = {}) {
    const img = this.o.stickers.get(name)
    if (!img) return
    this.save(c => {
      c.translate(x, y); c.rotate(rot)
      if (o.white) {
        const flat = this.layer(1)
        flat.drawImage(img, 30, 30, s, s); flat.globalCompositeOperation = 'source-in'; flat.fillStyle = '#fff'; flat.fillRect(0, 0, s + 60, s + 60)
        const q = (s + 60) * this.k
        for (let i = 0; i < 32; i++) c.drawImage(flat.canvas, 0, 0, q, q, -s / 2 - 30 + 9 * Math.cos(i / 5.09), -s / 2 - 30 + 9 * Math.sin(i / 5.09), s + 60, s + 60)
      }
      this.shadow(o.glow ?? 'rgba(0,0,0,.6)', o.glow ? 40 : 22, o.glow ? 0 : 12)
      c.drawImage(img, -s / 2, -s / 2, s, s)
    })
  }
  /** The clip's object with a hand-drawn circle round it and an arrow to it, kept off the face */
  object(x: number, y: number, s: number, o: { rot?: number; white?: boolean; glow?: string; ring?: string | null; ringW?: number; edge?: string | null; arrow?: [x: number, y: number, bend: number] | null; color?: string; arrowW?: number } = {}) {
    if (!this.o.sticker) return
    const right = x > W / 2, f = this.face
    if (f && y + s * .7 > f.y && y - s * .7 < f.y + f.h) {
      const over = right ? f.x + f.w - (x - s * .7) : x + s * .7 - f.x
      if (over > 0) { s *= Math.max(.68, 1 - over / (s * 1.4)); x = right ? Math.min(W - s * .72 - 8, Math.max(x, f.x + f.w + s * .7)) : Math.max(s * .72 + 8, Math.min(x, f.x - s * .7)) }
    }
    this.sticker(this.o.sticker, x, y, s, o.rot ?? -.2, { white: o.white, glow: o.glow })
    const ring = o.ring === undefined ? '#ff1c1c' : o.ring
    if (ring) this.ring(x, y, s * .71, s * .66, ring, o.ringW ?? 17, { edge: o.edge, glow: o.glow })
    if (o.arrow) { const a = Math.atan2(o.arrow[1] - y, o.arrow[0] - x); this.arrow(o.arrow[0], o.arrow[1], x + s * .82 * Math.cos(a), y + s * .82 * Math.sin(a), o.arrow[2], o.color ?? ring ?? '#ff1c1c', o.arrowW ?? 26, { edge: o.edge, glow: o.glow }) }
  }
  /** Not quite closed, the ends crossing */
  ring(x: number, y: number, rx: number, ry: number, color = '#ff1c1c', w = 17, o: { edge?: string | null; glow?: string; rot?: number } = {}) {
    this.save(c => {
      const path = () => { c.beginPath(); for (let i = 0; i <= 74; i++) { const a = -2 + i / 70 * 2 * Math.PI, q = 1 + .045 * Math.sin(a * 1.5 + 1) + i * .0007; c[i ? 'lineTo' : 'moveTo'](rx * q * Math.cos(a), ry * q * Math.sin(a)) } }
      c.translate(x, y); c.rotate(o.rot ?? -.12); c.lineCap = 'round'
      if (o.edge !== null) { path(); c.strokeStyle = o.edge ?? '#000'; c.lineWidth = w + 9; c.stroke() }
      if (o.glow) this.shadow(o.glow, 34)
      path(); c.strokeStyle = color; c.lineWidth = w; c.stroke()
    })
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
    this.save(c => {
      c.beginPath(); [...A, side(1), [x1, y1] as [number, number], side(-1), ...B].forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](...p)); c.closePath()
      if (o.edge !== null) { c.strokeStyle = o.edge ?? '#000'; c.lineWidth = 12; c.stroke() }
      if (o.glow) this.shadow(o.glow, 30)
      c.fillStyle = color; c.fill()
    })
  }
  /** The brand's logo on a white plate, at the top left (or right) */
  logo(right = false, y = 250) {
    const img = this.o.logo
    if (!img?.naturalWidth) return
    const s = Math.min(170 / img.naturalWidth, 96 / img.naturalHeight), w = img.naturalWidth * s, h = img.naturalHeight * s, x = right ? W - 50 - w - 36 : 50
    this.save(() => { this.shadow('rgba(0,0,0,.35)', 18, 6); this.round(x, y, w + 36, h + 28, 24, '#fff') })
    this.c.drawImage(img, x + 18, y + 14, w, h)
  }
}

/** (roundRect is missing in iPhones before iOS 16) */
export function roundRect(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2)
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath()
}
