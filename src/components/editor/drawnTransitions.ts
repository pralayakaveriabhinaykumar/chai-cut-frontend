/**
 * The drawn transitions (user, 2026-12-17: picked from our own samples): light, sparks, rings and film
 * looks, one frame of each on a canvas:
 *
 *     out = screen(mix(a, b, mask) × dark, light)
 *
 * The export draws the same ones frame by frame (chai-cut-backend src/python/drawn_transitions.py): the same
 * maths and the same random numbers (mulberry32), so keep the two files the same.
 *
 * Sizes are in S, the frame's shorter side; p runs 0 → 1 through the transition; what flickers changes by time.
 */
export const DRAWN_KINDS = ['redleak', 'filmburn', 'softburn', 'spinframe', 'speedlines', 'sparks', 'filmroll', 'oldfilm', 'digital', 'pixelring', 'dotring'] as const
export type DrawnKind = (typeof DRAWN_KINDS)[number]
export const isDrawn = (t: string): t is DrawnKind => (DRAWN_KINDS as readonly string[]).includes(t)

type Ctx = CanvasRenderingContext2D
type RGB = [number, number, number]

/** mulberry32: the same numbers as the export's */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const ss = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t) }
const bump = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2))

const lattices = new Map<number, Float64Array>()
/** Smooth noise, 0 → 1: a 16 × 16 lattice of random values, read between its points */
export function vnoise(seed: number, x: number, y: number) {
  let g = lattices.get(seed)
  if (!g) { const r = rng(seed); g = Float64Array.from({ length: 256 }, () => r()); lattices.set(seed, g) }
  const xi = Math.floor(x), yi = Math.floor(y)
  let fx = x - xi, fy = y - yi
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
  const x0 = ((xi % 16) + 16) % 16, x1 = (x0 + 1) % 16, y0 = ((yi % 16) + 16) % 16, y1 = (y0 + 1) % 16
  return (g[y0 * 16 + x0] * (1 - fx) + g[y0 * 16 + x1] * fx) * (1 - fy) + (g[y1 * 16 + x0] * (1 - fx) + g[y1 * 16 + x1] * fx) * fy
}

/** 0 → 1: black, ember, amber, pale gold (a lamp seen through film) */
function heat(v0: number, k = 1): RGB {
  const v = clamp01(v0)
  return [0.98 * v ** 0.8 * ss(0, 0.25, v) * k, 0.68 * v ** 1.75 * k, (0.5 * v ** 4 + 0.05 * v) * k]
}

// ── Canvases kept from frame to frame, by what they are for: each canvas drawn on has its own set (the
//    preview and the panel's small pictures are different sizes) ───────────────
const pools = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>()
let pool = new Map<string, HTMLCanvasElement>()
function canvas(name: string, w: number, h: number): Ctx {
  let c = pool.get(name)
  if (!c) { c = document.createElement('canvas'); pool.set(name, c) }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
  const x = c.getContext('2d')!
  x.setTransform(1, 0, 0, 1, 0, 0)
  x.globalAlpha = 1
  x.globalCompositeOperation = 'source-over'
  x.imageSmoothingEnabled = true
  return x
}
const cleared = (name: string, w: number, h: number) => { const x = canvas(name, w, h); x.clearRect(0, 0, w, h); return x }
const blacked = (name: string, w: number, h: number) => { const x = canvas(name, w, h); x.fillStyle = '#000'; x.fillRect(0, 0, w, h); return x }
const css = (r: number, g: number, b: number) => `rgb(${Math.round(clamp01(r) * 255)},${Math.round(clamp01(g) * 255)},${Math.round(clamp01(b) * 255)})`

/** Soft light (or a soft mask: the fourth number) worked out on a small picture, 72 across the shorter side */
function field(name: string, W: number, H: number, at: (x: number, y: number) => [number, number, number, number]) {
  const S = Math.min(W, H), gw = Math.round(W / S * 72), gh = Math.round(H / S * 72)
  const x = canvas(`f-${name}`, gw, gh), img = x.createImageData(gw, gh), d = img.data
  for (let j = 0, o = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++, o += 4) {
      const v = at((i + 0.5) / gw, (j + 0.5) / gh)
      d[o] = v[0] * 255 + 0.5; d[o + 1] = v[1] * 255 + 0.5; d[o + 2] = v[2] * 255 + 0.5; d[o + 3] = v[3] * 255 + 0.5   // (clamped by the array)
    }
  }
  x.putImageData(img, 0, 0)
  return x.canvas
}
function blob(x: number, y: number, r: number, cx: number, cy: number, rx: number, ry: number, ang: number) {
  const c = Math.cos(ang), s = Math.sin(ang), dx = x - cx, dy = (y - cy) * r
  return Math.exp(-(((dx * c + dy * s) / rx) ** 2 + ((-dx * s + dy * c) / ry) ** 2))
}
function lit(ctx: Ctx, pic: CanvasImageSource, W: number, H: number, alpha = 1) {
  ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = alpha
  ctx.drawImage(pic, 0, 0, W, H)
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1
}
function darker(ctx: Ctx, W: number, H: number, dark: number) {
  if (dark >= 1) return
  ctx.globalAlpha = 1 - dark; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1
}
function mixed(ctx: Ctx, a: CanvasImageSource, b: CanvasImageSource, t: number, W: number, H: number) {
  if (t < 1) ctx.drawImage(a, 0, 0, W, H)
  if (t > 0) { ctx.globalAlpha = t; ctx.drawImage(b, 0, 0, W, H); ctx.globalAlpha = 1 }
}
/** `pic` smeared over `len` px along one axis: halved and halved again, 64 looks in all */
function smear(name: string, pic: HTMLCanvasElement, len: number, axis: 'x' | 'y', W: number, H: number): HTMLCanvasElement {
  let cur = pic
  if (len < 3) return cur
  for (let k = 0, o = len / 4; k < 6 && o >= 0.25; k++, o /= 2) {
    const t = canvas(`${name}${k % 2}`, W, H), dx = axis === 'x' ? o : 0, dy = axis === 'y' ? o : 0
    t.drawImage(cur, 0, 0)
    t.drawImage(cur, -dx, -dy)
    t.globalAlpha = 0.5
    t.drawImage(cur, dx, dy)
    cur = t.canvas
  }
  return cur
}

// ── The numbers each one moves by (the export's, one for one) ─────────────────

export function spinFrame(W: number, H: number, p: number) {
  const s = Math.min(W, H)
  const half = 0.22 + 0.02 * Math.sin(p * 9) + 1.35 * Math.max(1, Math.hypot(W, H) / s / 2.04) * ss(0.42, 0.95, p) ** 1.6
  const ang = (-135 + 135 * ss(0, 0.95, p)) * Math.PI / 180
  const reach = 1.42 * half * s
  const sc = Math.min(1, Math.max(0.7, reach / (0.5 * W), reach / (0.42 * H)))
  return { half: half * s, ang, sc, by: 0.42 - 0.07 * (1 - sc) / 0.3, a: 1 + 0.06 * ss(0, 1, p), shown: ss(0.28, 0.46, p), dark: 1 - 0.3 * ss(0, 0.3, p), lines: ss(0, 0.12, p) * (1 - ss(0.82, 1, p)) }
}

export function oldJitter(S: number, p: number, ms: number) {
  const e = ss(0, 0.2, p) * (1 - ss(0.8, 1, p))
  const r = rng(300 + Math.trunc(p * ms / 1000 * 24))
  const lim = 0.012 * S
  const x = (r() - 0.5) * 0.016 * S, y = (r() - 0.5) * 0.024 * S
  return { e, slip: ss(0.4, 0.6, p), gap: 0.064 * S, size: 1 + 0.03 * e, x: Math.max(-lim, Math.min(lim, x)) * e, y: Math.max(-lim, Math.min(lim, y)) * e, lamp: 1 - 0.16 * r(), r }
}

export function digitalRows(p: number, ms: number) {
  const k = Math.trunc(p * ms / 1000 * 15)
  const r = rng(500 + k)
  const e = Math.sin(Math.PI * p) ** 0.8
  const rows = new Array<number>(160).fill(0)
  for (let i = Math.trunc(11 * e); i > 0; i--) {
    const y = Math.trunc(r() * 160), h = 1 + Math.trunc(r() * 11), d = (r() + r() + r() - 1.5) * 0.23 * e
    for (let q = y; q < Math.min(160, y + h); q++) rows[q] = Math.max(-0.1, Math.min(0.1, d))
  }
  return { rows, split: Math.trunc(13 * e * (1 + k % 2)) / 720, e, r }
}

export const ringRadius = (W: number, H: number, p: number) => -0.25 + (Math.hypot(W, H) / W + 1) * (1 - (1 - p) ** 1.35)
const ringFade = (p: number) => ss(0, 0.12, p) * (1 - ss(0.84, 1, p))
const BAND = 0.42

type Cell = { x: number; y: number; x2: number; y2: number; d: number; lit: number; off: number; wd: number }
let cells: { W: number; H: number; list: Cell[] } | null = null
export function pixelCells(W: number, H: number): Cell[] {
  if (cells && cells.W === W && cells.H === H) return cells.list
  const r = rng(1207), z = W * 44 / 720, list: Cell[] = []
  const ny = Math.ceil(H / 2 / z), nx = Math.ceil(W / 2 / z)
  for (let gy = -ny; gy < ny; gy++) {
    for (let gx = -nx; gx < nx; gx++) {
      const split = r() <= 0.34
      for (const [u, v] of split ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]]) {
        const n = split ? 0.5 : 1
        const x0 = W / 2 + (gx + u * n) * z, y0 = H / 2 + (gy + v * n) * z
        const d = Math.hypot(x0 + n * z / 2 - W / 2, y0 + n * z / 2 - H / 2) / (W / 2)
        const a1 = r(), a2 = r(), a3 = r(), a4 = r(), a5 = r(), a6 = r()
        const lt = a1 < 0.27 ? 0 : a2 < 0.13 ? 1 : 0.22 + 0.58 * a3
        list.push({ x: Math.floor(x0 + 0.5), y: Math.floor(y0 + 0.5), x2: Math.floor(x0 + n * z + 0.5), y2: Math.floor(y0 + n * z + 0.5), d: d + (a4 - 0.5) * 0.26, lit: lt, off: (a5 - 0.5) * 0.4, wd: 0.6 + 0.5 * a6 })
      }
    }
  }
  cells = { W, H, list }
  return list
}

type Spark = { sp: number; dl: number; x0: number; y0: number; tilt: number; h: number; w: number }
let sparkList: Spark[] | null = null
function sparks(): Spark[] {
  if (!sparkList) {
    const r = rng(77)
    sparkList = Array.from({ length: 420 }, () => {
      const sp = 1 + 1.4 * r(), dl = 0.45 * r(), x0 = -0.9 + 1.95 * r(), y0 = 0.7 + 0.8 * r(), tilt = 0.35 + 0.75 * r(), h = r(), w = r()
      return { sp, dl, x0, y0, tilt, h, w: w < 0.3 ? 1 : w < 0.6 ? 2 : w < 0.82 ? 3 : w < 0.94 ? 5 : 9 }
    })
  }
  return sparkList
}

let grain: { dark: HTMLCanvasElement; light: HTMLCanvasElement } | null = null
function grains() {
  if (!grain) {
    const r = rng(4242)
    const v = Array.from({ length: 65536 }, () => r())
    const make = (rgb: number, alpha: (g: number) => number) => {
      const c = document.createElement('canvas'); c.width = c.height = 256
      const x = c.getContext('2d')!, img = x.createImageData(256, 256)
      v.forEach((g, i) => { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = rgb; img.data[i * 4 + 3] = alpha(g) * 255 + 0.5 })
      x.putImageData(img, 0, 0)
      return c
    }
    grain = { dark: make(0, g => 0.3 * (1 - g)), light: make(255, g => 0.1 * g) }
  }
  return grain
}

/** The line dots a print is made of (Speed lines), as a tile that leaves the dots and dims between them */
const dotTiles = new Map<number, HTMLCanvasElement>()
function dotTile(d: number) {
  let c = dotTiles.get(d)
  if (!c) {
    c = document.createElement('canvas'); c.width = c.height = 2 * d
    const x = c.getContext('2d')!, img = x.createImageData(2 * d, 2 * d)
    for (let j = 0; j < 2 * d; j++) for (let i = 0; i < 2 * d; i++) {
      const o = (j * 2 * d + i) * 4, v = Math.hypot(i - d + 0.5, j - d + 0.5) < d * 0.78 ? 255 : 107
      img.data[o] = img.data[o + 1] = img.data[o + 2] = v; img.data[o + 3] = 255
    }
    x.putImageData(img, 0, 0)
    dotTiles.set(d, c)
  }
  return c
}

const HEAVY: DrawnKind[] = ['speedlines', 'filmroll', 'oldfilm', 'digital']

/**
 * One frame of a drawn transition: `a` (the outgoing picture) giving way to `b`, `p` from 0 to 1, the whole
 * of it `ms` long. Both are canvases (or pictures) that fill the frame.
 */
export function drawDrawnTransition(ctx: Ctx, a: HTMLCanvasElement, b: HTMLCanvasElement, p0: number, ms: number, kind: DrawnKind) {
  const W = ctx.canvas.width, H = ctx.canvas.height
  if (W < 2 || H < 2) return
  // (the heavy ones are drawn 720 across at most and stretched: at 1080 they fell to 20 pictures a second
  //  on a plain laptop, and they are smeared, grainy or torn anyway)
  if (Math.min(W, H) > 720 && HEAVY.includes(kind)) {
    const k = 720 / Math.min(W, H)
    let own = pools.get(ctx.canvas)
    if (!own) { own = new Map(); pools.set(ctx.canvas, own) }
    pool = own
    const small = canvas('small', Math.round(W * k), Math.round(H * k))
    drawDrawnTransition(small, a, b, p0, ms, kind)
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(small.canvas, 0, 0, W, H)
    ctx.restore()
    return
  }
  pool = pools.get(ctx.canvas) ?? new Map()
  pools.set(ctx.canvas, pool)
  const p = clamp01(p0), S = Math.min(W, H), r = H / W, px = S / 720
  const sin = Math.sin(Math.PI * p)
  ctx.save()
  ctx.imageSmoothingEnabled = true
  switch (kind) {
    case 'redleak': {
      const e = sin ** 1.2
      mixed(ctx, a, b, ss(0.36, 0.64, p), W, H)
      darker(ctx, W, H, 1 - 0.18 * e)
      lit(ctx, field('light', W, H, (x, y) => {
        const n = e * (0.7 + 0.5 * vnoise(1, x * 2 + 1.8 * p, y * 3 + 0.6))
        const l1 = blob(x, y, r, -0.06 + 0.12 * p, 0.15 + 0.7 * p, 0.2, 0.8, 0.25), l2 = blob(x, y, r, 1.06 - 0.1 * p, 0.95 - 0.7 * p, 0.22, 0.75, -0.2), l3 = blob(x, y, r, p, 1.02, 0.6, 0.2, 0)
        return [(l1 + l2 + 0.8 * l3) * n, (0.2 * l1 + 0.4 * l2 + 0.08 * l3) * n, (0.05 * l1 + 0.1 * l2 + 0.08 * l3) * n, 1]
      }), W, H)
      break
    }
    case 'filmburn': {
      const ends = ss(0, 0.1, p) * (1 - ss(0.9, 1, p))
      const edge = (x: number, y: number) => (p * 2.4 - 0.62) - (1 - y) * 0.7 - (1 - x) * 0.25 + (vnoise(2, x * 1.5 + 0.45 + 0.3 * p, y * 2.5 + 1.5 * p) - 0.5) * 0.45
      // (worked out once for the three pictures below: they ask for the same places in the same order)
      const fronts: number[] = []
      let at = 0
      const front = (x: number, y: number) => {
        const k = at++ % cells72
        return fronts[k] ?? (fronts[k] = edge(x, y))
      }
      const cells72 = Math.round(W / S * 72) * Math.round(H / S * 72)
      ctx.drawImage(a, 0, 0, W, H)
      const m = cleared('m', W, H)
      m.drawImage(b, 0, 0, W, H)
      m.globalCompositeOperation = 'destination-in'
      m.drawImage(field('mask', W, H, (x, y) => [0, 0, 0, ss(-0.1, 0.16, front(x, y))]), 0, 0, W, H)
      ctx.drawImage(m.canvas, 0, 0)
      const burn = (x: number, y: number) => Math.exp(-((front(x, y) / 0.3) ** 2)) * ends
      ctx.drawImage(field('dark', W, H, (x, y) => [0, 0, 0, 0.3 * burn(x, y)]), 0, 0, W, H)
      lit(ctx, field('light', W, H, (x, y) => [...heat(burn(x, y) * 0.9), 1]), W, H)
      break
    }
    case 'softburn': {
      const e = sin ** 1.5
      const m = canvas('m', W, H)
      mixed(m, a, b, ss(0.34, 0.66, p), W, H)
      ctx.drawImage(m.canvas, 0, 0)
      // (its glow: the same picture 24 across, made smaller by halves so nothing is skipped, stretched back)
      let cur = m.canvas, w = W, h = H
      const tw = Math.max(2, Math.round(W / S * 24)), th = Math.max(2, Math.round(H / S * 24))
      for (let k = 0; w > tw || h > th; k++) {
        const nw = Math.max(tw, Math.ceil(w / 2)), nh = Math.max(th, Math.ceil(h / 2)), t = canvas(`s${k}`, nw, nh)
        t.drawImage(cur, 0, 0, w, h, 0, 0, nw, nh)
        cur = t.canvas; w = nw; h = nh
      }
      ctx.globalAlpha = 0.8 * e
      ctx.drawImage(cur, 0, 0, w, h, 0, 0, W, H)
      ctx.globalAlpha = 1
      lit(ctx, field('light', W, H, (x, y) => { const n = 0.46 * (0.4 + vnoise(4, x * 1.5 + 1.5 * p, y * 2.5 + 0.75)) * e; return [n, 0.78 * n, 0.52 * n, 1] }), W, H)
      break
    }
    case 'spinframe': {
      const f = spinFrame(W, H, p), cx = W / 2, cy = H * 0.42
      ctx.drawImage(a, cx - cx * f.a, H / 2 - H / 2 * f.a, W * f.a, H * f.a)
      darker(ctx, W, H, f.dark)
      if (f.shown > 0) {
        ctx.save()
        ctx.beginPath()
        ctx.translate(cx, cy); ctx.rotate(f.ang); ctx.rect(-f.half, -f.half, 2 * f.half, 2 * f.half); ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clip()
        ctx.globalAlpha = f.shown
        ctx.drawImage(b, cx - cx * f.sc, cy - f.by * H * f.sc, W * f.sc, H * f.sc)
        ctx.restore()
      }
      if (f.lines > 0) {
        ctx.globalCompositeOperation = 'screen'
        ctx.lineJoin = 'round'; ctx.lineCap = 'round'
        for (let t = 2; t >= 0; t--) {
          const k = [1, 0.4, 0.18][t] * f.lines
          for (const [size, ang, color, w] of [[f.half * 1.12, f.ang - t * 0.07, css(k, k, k), 7], [f.half * 0.72, -f.ang * 1.25 + t * 0.07, css(0.8 * k, k, 0.05 * k), 5]] as const) {
            if (size > 2 * Math.hypot(W, H)) continue
            ctx.save()
            ctx.translate(cx, cy); ctx.rotate(ang)
            ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, w * px)
            for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
              ctx.beginPath(); ctx.moveTo(sx * size, sy * size * 0.58); ctx.lineTo(sx * size, sy * size); ctx.lineTo(sx * size * 0.58, sy * size); ctx.stroke()
            }
            ctx.restore()
          }
        }
      }
      break
    }
    case 'speedlines': {
      const e = sin ** 0.9, s = ss(0.15, 0.85, p)
      const m = blacked('m', W, H)
      m.drawImage(a, -s * W, 0, W, H)
      m.drawImage(b, (1 - s) * W, 0, W, H)
      ctx.drawImage(smear('sx', m.canvas, 0.264 * S * e, 'x', W, H), 0, 0)
      darker(ctx, W, H, 1 - 0.38 * e)
      const L = blacked('l', W, H), n = rng(50 + Math.trunc(p * ms / 1000 * 30))
      L.globalCompositeOperation = 'lighten'
      for (let k = Math.trunc(26 * e) + 1; k > 0; k--) {
        const y = Math.trunc(n() * H), q = n(), x0 = (-0.5 + 1.5 * n()) * W, ln = (0.33 + 1.67 * n()) * W, v = 0.35 + 0.65 * n()
        const th = Math.max(1, Math.round((q < 0.2 ? 1 : q < 0.42 ? 2 : q < 0.62 ? 3 : q < 0.78 ? 5 : q < 0.9 ? 9 : q < 0.97 ? 18 : 30) * px))
        const g = L.createLinearGradient(x0, 0, x0 + ln, 0)
        g.addColorStop(0, css(0.95 * 0.15 * v, 0.97 * 0.15 * v, 0.15 * v)); g.addColorStop(1, css(0.95 * v, 0.97 * v, v))
        L.fillStyle = g
        L.fillRect(Math.round(x0), y, Math.round(ln), th)
      }
      L.globalCompositeOperation = 'multiply'
      L.fillStyle = L.createPattern(dotTile(Math.max(2, Math.round(5 * px))), 'repeat')!
      L.fillRect(0, 0, W, H)
      lit(ctx, L.canvas, W, H, Math.min(1, e * 1.3))
      break
    }
    case 'sparks': {
      mixed(ctx, a, b, ss(0.38, 0.62, p), W, H)
      darker(ctx, W, H, 1 - 0.3 * sin)
      const g = bump(p, 0.5, 0.24), ends = ss(0, 0.12, p) * (1 - ss(0.88, 1, p))
      lit(ctx, field('light', W, H, (_x, y) => [...heat(Math.min(0.85, g * (0.95 * ss(0.45, 1.1, y) + 0.12)) * ends), 1]), W, H)
      const q = S / 120, near = blacked('l', W, H), far = blacked('far', Math.round(W / q), Math.round(H / q))
      near.lineCap = far.lineCap = 'round'
      sparks().forEach((sk, k) => {
        const t = p - sk.dl
        if (t <= 0) return
        const x = sk.x0 + t * sk.sp * sk.tilt + 0.015 * Math.sin(9 * t + k), y = sk.y0 - t * sk.sp, ln = 0.01 + 0.018 * sk.sp
        if (y < -0.1 || y > 1.1 || x < -0.1 || x > 1.1) return
        const c: RGB = [1, 0.35 + 0.5 * sk.h, 0.1 + 0.5 * sk.h ** 3]
        const line = (to: Ctx, scale: number, w: number, m: number) => {
          to.strokeStyle = css(c[0] * m, c[1] * m, c[2] * m); to.lineWidth = w
          to.beginPath(); to.moveTo((x - ln * sk.tilt) * W / scale, (y + ln) * H / scale); to.lineTo(x * W / scale, y * H / scale); to.stroke()
        }
        if (sk.w < 5) line(near, 1, Math.max(1, sk.w * px), Math.min(1, sk.w * px))
        line(far, q, Math.max(1, sk.w / 6), (sk.w < 5 ? 0.5 : 0.55) * Math.min(1, sk.w / 6))
      })
      const on = Math.min(1, sin * 1.8)
      lit(near, far.canvas, W, H)
      lit(ctx, near.canvas, W, H, on)
      break
    }
    case 'filmroll': {
      const s = ss(0.12, 0.88, p), v = sin ** 1.1
      const m = canvas('m', W, H)
      m.fillStyle = css(0.25, 0.05, 0.01); m.fillRect(0, 0, W, H)
      m.drawImage(a, 0, -s * 2 * H, W, H)
      m.drawImage(b, 0, (2 - 2 * s) * H, W, H)
      ctx.drawImage(smear('sy', m.canvas, 0.097 * S * v, 'y', W, H), 0, 0)
      lit(ctx, field('light', W, H, (x, y) => [...heat(Math.exp(-(((y + s * 2 - 1.5) / 0.55) ** 2)) * (0.85 + 0.3 * (vnoise(8, x + 0.4, y * 6 + 6 * p) - 0.5)) * 0.95 * v, 0.75 + 0.25 * (1 - x)), 1]), W, H)
      // the film's holes, lit through
      ctx.globalCompositeOperation = 'screen'
      const step = H / 6.2, hh = step * 0.24
      for (let k = -13; k < 8; k++) {
        const y = (k + 0.5) * step + 12 * (1 - s) * step
        if (y + hh < 0 || y - hh > H) continue
        const g = 0.9 * v * clamp01(Math.exp(-(((y / H + s * 2 - 1.5) / 0.55) ** 2)))
        ctx.fillStyle = css(g, 0.93 * g, 0.4 * g)
        ctx.fillRect(Math.round(0.023 * W), Math.round(y - hh), Math.round(0.064 * W), Math.round(2 * hh))
      }
      break
    }
    case 'oldfilm': {
      const j = oldJitter(S, p, ms), n = j.r
      const m = blacked('m', W, H)
      // the picture slips up a frame, shaken in the gate
      m.translate(W / 2 + j.x, H / 2 + j.y); m.scale(j.size, j.size); m.translate(-W / 2, -H / 2)
      m.drawImage(a, 0, -j.slip * (H + j.gap), W, H)
      m.drawImage(b, 0, (1 - j.slip) * (H + j.gap), W, H)
      ctx.drawImage(m.canvas, 0, 0)
      if (j.e <= 0) break
      const t = canvas('old', W, H)
      t.drawImage(m.canvas, 0, 0)
      t.globalCompositeOperation = 'saturation'; t.fillStyle = '#808080'; t.fillRect(0, 0, W, H)
      t.globalCompositeOperation = 'multiply'; t.fillStyle = css(1, 0.86, 0.64); t.fillRect(0, 0, W, H)
      const t2 = canvas('old2', W, H)
      t2.drawImage(t.canvas, 0, 0)
      t2.globalCompositeOperation = 'lighter'; t2.globalAlpha = 0.25
      t2.drawImage(t.canvas, 0, 0)
      t2.globalCompositeOperation = 'source-over'; t2.globalAlpha = 1
      t2.drawImage(field('vignette', W, H, (x, y) => [0, 0, 0, 0.5 * clamp01(((x - 0.5) ** 2 + (y - 0.5) ** 2) * 1.7)]), 0, 0, W, H)
      darker(t2, W, H, j.lamp)
      const scratches: [number, number, number][] = []
      for (let k = 0; k < 3; k++) scratches.push([n() * W, (n() - 0.5) * 0.016 * S, 0.25 + 0.35 * n()])
      t2.fillStyle = '#000'; t2.strokeStyle = '#000'
      for (let k = 0; k < 12; k++) {
        const x = n() * W, y = n() * H, rx = (1 + 4 * n()) * px, ry = (1 + 7 * n()) * px, ang = n() * Math.PI
        t2.globalAlpha = 0.85 * (0.5 + 0.5 * n())
        t2.beginPath(); t2.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2); t2.fill()
      }
      if (n() < 0.5) {
        const x = n() * W, y = n() * H, rx = (20 + 40 * n()) * px, ry = (8 + 22 * n()) * px, ang = n() * Math.PI
        t2.globalAlpha = 0.85 * 0.9; t2.lineWidth = Math.max(1, 2 * px)
        t2.beginPath(); t2.ellipse(x, y, rx, ry, ang, 0, 200 * Math.PI / 180); t2.stroke()
      }
      const z = Math.max(1, Math.round(S / 360)), gx = Math.trunc(n() * 256), gy = Math.trunc(n() * 256), gr = grains()
      const speckle = (tile: HTMLCanvasElement, op: GlobalCompositeOperation) => {
        t2.save()
        t2.globalAlpha = 1; t2.globalCompositeOperation = op; t2.imageSmoothingEnabled = false
        t2.scale(z, z); t2.translate(gx - 256, gy - 256)
        t2.fillStyle = t2.createPattern(tile, 'repeat')!
        t2.fillRect(0, 0, W / z + 512, H / z + 512)
        t2.restore()
      }
      speckle(gr.dark, 'source-over')
      t2.globalCompositeOperation = 'screen'
      for (const [x, dx, v] of scratches) {
        t2.globalAlpha = v * Math.min(1, px); t2.strokeStyle = '#fff'; t2.lineWidth = Math.max(1, px)
        t2.beginPath(); t2.moveTo(x, 0); t2.lineTo(x + dx, H); t2.stroke()
      }
      speckle(gr.light, 'screen')
      ctx.globalAlpha = j.e
      ctx.drawImage(t2.canvas, 0, 0)
      break
    }
    case 'digital': {
      const { rows, split, e, r: n } = digitalRows(p, ms)
      const g = rng(9), w = ss(0.2, 0.8, p) * 1.02
      const m = canvas('m', W, H)
      m.drawImage(a, 0, 0, W, H)
      const full = canvas('m2', W, H)
      full.drawImage(b, 0, 0, W, H)
      for (let cy = 0; cy < 20; cy++) for (let cx = 0; cx < 6; cx++) {
        if (g() >= w) continue
        const x = Math.floor(cx * W / 6 + 0.5), y = Math.floor(cy * H / 20 + 0.5), x2 = Math.floor((cx + 1) * W / 6 + 0.5), y2 = Math.floor((cy + 1) * H / 20 + 0.5)
        if (x2 > x && y2 > y) m.drawImage(full.canvas, x, y, x2 - x, y2 - y, x, y, x2 - x, y2 - y)
      }
      // the rows torn sideways (what leaves on one side comes back on the other), a run of the same at a time
      const torn = canvas('torn', W, H)
      for (let q = 0; q < 160;) {
        let to = q + 1
        while (to < 160 && rows[to] === rows[q]) to++
        const y = Math.ceil(q * H / 160), y2 = Math.ceil(to * H / 160), d = Math.round(rows[q] * W)
        if (y2 > y) for (const x of d === 0 ? [0] : [d, d > 0 ? d - W : d + W]) torn.drawImage(m.canvas, 0, y, W, y2 - y, x, y, W, y2 - y)
        q = to
      }
      const off = Math.round(split * S)
      if (off === 0) ctx.drawImage(torn.canvas, 0, 0)
      else {
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H)
        for (const [color, d] of [['#f00', off], ['#0f0', 0], ['#00f', -off]] as const) {
          const c = canvas('plane', W, H)
          for (const x of d === 0 ? [0] : [d, d > 0 ? d - W : d + W]) c.drawImage(torn.canvas, x, 0)
          c.globalCompositeOperation = 'multiply'; c.fillStyle = color; c.fillRect(0, 0, W, H)
          ctx.globalCompositeOperation = 'lighter'
          ctx.drawImage(c.canvas, 0, 0)
        }
        ctx.globalCompositeOperation = 'source-over'
      }
      // (every other line a little darker, as a screen's)
      const q = Math.max(1, Math.round(2 * px))
      ctx.globalAlpha = 0.12 * e; ctx.fillStyle = '#000'
      for (let y = 0; y < H; y += 2 * q) ctx.fillRect(0, y, W, q)
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'screen'
      for (let k = Math.trunc(5 * e + 0.5); k > 0; k--) {
        const y = Math.trunc(n() * 0.93 * H), h = Math.trunc((24 + 60 * n()) * px), x = Math.trunc((-0.11 + 0.95 * n()) * W), wd = Math.trunc((0.22 + 0.5 * n()) * W)
        const v = Array.from({ length: 20 }, () => n())
        for (let j = 0; j < h; j += Math.max(2, Math.round(8 * px))) for (let c = 0; c < 20; c++) {
          const xa = x + Math.floor(wd * c / 20), xb = x + Math.floor(wd * (c + 1) / 20)
          ctx.fillStyle = css(0.85 * 0.8 * v[c], 0.97 * 0.8 * v[c], 0.8 * v[c])
          ctx.fillRect(xa, y + j, xb - xa, Math.max(1, Math.round(5 * px)))
        }
      }
      ctx.fillStyle = '#fff'
      for (let k = Math.trunc(16 * e); k > 0; k--) {
        const x = Math.trunc(n() * W), y = Math.trunc(n() * H), ln = Math.trunc((10 + 100 * n()) * px), t = n()
        ctx.fillRect(x, y, ln, Math.max(1, Math.round((t < 0.34 ? 2 : t < 0.67 ? 4 : 6) * px)))
      }
      break
    }
    case 'pixelring': {
      const R = ringRadius(W, H, p), f = ringFade(p), list = pixelCells(W, H)
      ctx.drawImage(a, 0, 0, W, H)
      const m = cleared('m', W, H)
      for (const c of list) {
        const t = ss(-0.05, 0.05, R - c.d)
        if (t > 0) { m.globalAlpha = t; m.fillRect(c.x, c.y, c.x2 - c.x, c.y2 - c.y) }
      }
      m.globalAlpha = 1; m.globalCompositeOperation = 'source-in'
      m.drawImage(b, 0, 0, W, H)
      ctx.drawImage(m.canvas, 0, 0)
      ctx.globalCompositeOperation = 'screen'
      for (const c of list) {
        const v = (0.97 * c.lit * Math.exp(-(((c.d + c.off - R) / (BAND * c.wd)) ** 2)) + 0.1 * Math.exp(-(((c.d - R) / BAND) ** 2))) * f
        if (v > 0.002) { ctx.fillStyle = css(0.96 * v, 0.98 * v, v); ctx.fillRect(c.x, c.y, c.x2 - c.x, c.y2 - c.y) }
      }
      break
    }
    case 'dotring': {
      const R = ringRadius(W, H, p), f = ringFade(p), q = W / 36, ny = Math.ceil(H / 2 / q), TAU = Math.PI * 2
      ctx.drawImage(a, 0, 0, W, H)
      const m = cleared('m', W, H), L = blacked('l', W, H)
      m.beginPath()
      for (let j = -ny; j < ny; j++) for (let k = -18; k < 18; k++) {
        const x = (k + 0.5) * q, y = (j + 0.5) * q, d = Math.hypot(x, y) / (W / 2)
        const o = q * 0.78 * ss(-0.2, 0.2, R - d)
        if (o > 0.35) { m.moveTo(W / 2 + x + o, H / 2 + y); m.arc(W / 2 + x, H / 2 + y, o, 0, TAU) }
        const g = Math.exp(-(((d - R) / BAND) ** 2))
        if (g > 0.02 && f > 0) {
          const v = (0.25 + 0.72 * g) * ss(0.02, 0.12, g) * f
          L.fillStyle = css(0.97 * v, 0.98 * v, v)
          L.beginPath(); L.arc(W / 2 + x, H / 2 + y, q * 0.43 * g ** 0.7, 0, TAU); L.fill()
        }
      }
      m.fill()
      m.globalCompositeOperation = 'source-in'
      m.drawImage(b, 0, 0, W, H)
      ctx.drawImage(m.canvas, 0, 0)
      lit(ctx, L.canvas, W, H)
      break
    }
  }
  ctx.restore()
}
