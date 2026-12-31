/**
 * The one colour engine (owner, 31 Dec 2026: colour grading and video enhancement as features of their own). THE SAME FILE in both
 * repos: worker src/lib/look.ts, website src/lib/shared/look.ts (look.test.ts in each holds the same fingerprint of what it makes).
 *
 *  LOOKS              the named looks, as data. The first eleven are our own reel and talking-head grades (python/reel.py LOOKS,
 *                     scripts/multitake/grade.py GRADES), number for number.
 *  gradeTable(grade)  a grade (a look, its strength, fine changes, a match) as a table of colours: the browser draws with it
 *                     (WebGL), the export writes it as a .cube. One table, so the preview is the export.
 *  A clip's look (clips.look) and what the worker measured in its footage (clips.look_read) are at the end.
 *
 * Order: enhance first, then grade. In a grade: match → look (by its strength, skin held) → fine changes.
 */

// ── The looks ────────────────────────────────────────────────────────────────

/** What a look does, in this order. The words of ffmpeg's own filters, which the reels' grades were written in */
export interface LookSteps {
  /** ffmpeg curves=master: points [in, out] 0-1, natural cubic */
  curve?: [number, number][]
  /** …of one channel */
  red?: [number, number][]; blue?: [number, number][]
  /** ffmpeg vibrance=intensity (as our build does it: more the stronger a colour already is, up to twice as much) */
  vibrance?: number
  /** ffmpeg colorbalance (shadows, mids, highlights × red, green, blue) */
  balance?: Partial<Record<'rs' | 'gs' | 'bs' | 'rm' | 'gm' | 'bm' | 'rh' | 'gh' | 'bh', number>>
  /** ffmpeg eq: brightness, contrast, saturation (on video levels, as ffmpeg does) */
  eq?: { b?: number; c?: number; s?: number; /** Before the balance, not after it */ first?: true }
}
export interface Look { id: string; name: string; about: string; steps: LookSteps; /** How firmly skin is held to its own colour, 0-1 (0: black and white) */ skin: number; /** Full strength in the editor, in times the steps (a reel lays them on footage it has corrected: there they are meant to be hardly seen) */ push?: number }

export const LOOKS: Look[] = [
  // (python/reel.py LOOKS)
  { id: 'reel', name: 'Clean', about: 'Depth and true colour', skin: 0.9, push: 1.2,
    steps: { curve: [[0, 0.015], [0.1, 0.118], [0.22, 0.24], [0.5, 0.52], [0.78, 0.81], [1, 0.995]], vibrance: 0.15, balance: { rs: -0.02, bs: 0.03, rm: 0.015, bm: -0.015 } } },
  { id: 'reel_warm', name: 'Warm', about: 'Soft indoor warmth', skin: 0.9, push: 2,
    steps: { curve: [[0, 0.02], [0.1, 0.12], [0.22, 0.243], [0.5, 0.525], [0.78, 0.815], [1, 0.99]], vibrance: 0.16, balance: { rm: 0.035, gm: 0.01, bm: -0.03, rh: 0.015, bh: -0.01 } } },
  { id: 'reel_gold', name: 'Golden hour', about: 'Evening sun', skin: 0.95, push: 1.5,
    steps: { curve: [[0, 0.02], [0.1, 0.12], [0.22, 0.243], [0.5, 0.525], [0.78, 0.815], [1, 0.98]], vibrance: 0.14, balance: { rm: 0.07, gm: 0.025, bm: -0.07, rh: 0.06, gh: 0.02, bh: -0.07 } } },
  { id: 'reel_grey', name: 'Fresh', about: 'Colour for a grey day', skin: 0.9, push: 1.2,
    steps: { curve: [[0, 0.02], [0.1, 0.112], [0.2, 0.21], [0.35, 0.36], [0.5, 0.515], [0.8, 0.81], [1, 0.97]], vibrance: 0.38, balance: { rs: -0.05, gs: 0.005, bs: 0.06, rm: 0.02, bm: -0.015, rh: 0.018, gh: 0.006, bh: -0.018 } } },
  { id: 'reel_night', name: 'Night', about: 'Deep blacks, bright lights', skin: 0.9, push: 1.3,
    steps: { curve: [[0, 0], [0.15, 0.11], [0.5, 0.52], [0.8, 0.86], [1, 1]], vibrance: 0.25, balance: { bs: 0.03, rh: 0.02 } } },
  // (scripts/multitake/grade.py GRADES)
  { id: 'warm_film', name: 'Film', about: 'Soft blacks, warm print', skin: 0.9, push: 1.6,
    steps: { curve: [[0, 0.04], [0.5, 0.5], [1, 0.96]], balance: { rm: 0.045, gm: 0.015, bm: -0.04 }, eq: { s: 0.95 } } },
  { id: 'moody_dark', name: 'Moody', about: 'Low light, cool shadows', skin: 0.95, push: 1.2,
    steps: { eq: { b: -0.035, c: 1.16, s: 0.82, first: true }, balance: { bs: 0.05, bm: 0.02, rh: 0.02 } } },
  { id: 'vintage_fade', name: 'Vintage', about: 'Faded, like an old print', skin: 0.9, push: 1.1,
    steps: { curve: [[0, 0.09], [0.5, 0.5], [1, 0.9]], balance: { rh: 0.05, gh: 0.02, bs: 0.05 }, eq: { s: 0.78 } } },
  { id: 'cool_tech', name: 'Cool', about: 'Clean and blue', skin: 0.97, push: 3,
    steps: { balance: { bs: 0.05, bm: 0.025, rh: -0.015, gs: 0.01 }, eq: { c: 1.03, s: 0.97 } } },
  { id: 'bw_punch', name: 'Black & white', about: 'Strong contrast, no colour', skin: 0,
    steps: { eq: { b: -0.02, c: 1.22, s: 0 } } },
  // (new)
  { id: 'cinema', name: 'Cinematic', about: 'Teal shadows, orange light', skin: 0.9,
    steps: { curve: [[0, 0.01], [0.2, 0.165], [0.5, 0.5], [0.8, 0.83], [1, 0.97]], balance: { rs: -0.16, gs: 0.02, bs: 0.13, rm: 0.03, bm: -0.03, rh: 0.07, gh: 0.015, bh: -0.09 }, eq: { s: 1.05 } } },
  { id: 'vivid', name: 'Vivid', about: 'Bright, strong colour', skin: 0.9,
    steps: { curve: [[0, 0.01], [0.25, 0.27], [0.5, 0.57], [0.75, 0.82], [1, 1]], vibrance: 0.4, eq: { s: 1.08 } } },
  { id: 'pastel', name: 'Pastel', about: 'Light, soft, airy', skin: 0.9,
    steps: { curve: [[0, 0.11], [0.25, 0.36], [0.5, 0.61], [0.75, 0.81], [1, 0.97]], balance: { rs: 0.03, bs: 0.05, rm: 0.015, bm: 0.015 }, eq: { s: 0.8 } } },
]
export const lookOf = (id: string | null | undefined): Look | null => LOOKS.find(l => l.id === id) ?? null

// ── Colour sums ──────────────────────────────────────────────────────────────

type RGB = [number, number, number]
const clip01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, x: number) => { const t = clip01((x - a) / (b - a)); return t * t * (3 - 2 * t) }
const luma = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const toGam = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
const f3 = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
const g3 = (t: number) => (t > 0.206893 ? t ** 3 : (t - 16 / 116) / 7.787)
/** sRGB 0-1 → Lab (D65) */
export function lab(c: RGB): RGB {
  const r = toLin(clip01(c[0])), g = toLin(clip01(c[1])), b = toLin(clip01(c[2]))
  const x = f3((0.412453 * r + 0.35758 * g + 0.180423 * b) / 0.950456), y = f3(0.212671 * r + 0.71516 * g + 0.072169 * b), z = f3((0.019334 * r + 0.119193 * g + 0.950227 * b) / 1.088754)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}
export function unlab(c: RGB): RGB {
  const fy = (c[0] + 16) / 116, X = g3(fy + c[1] / 500) * 0.950456, Y = g3(fy), Z = g3(fy - c[2] / 200) * 1.088754
  return [3.240479 * X - 1.53715 * Y - 0.498535 * Z, -0.969256 * X + 1.875991 * Y + 0.041556 * Z, 0.055648 * X - 0.204043 * Y + 1.057311 * Z]
    .map(v => clip01(toGam(Math.max(0, v)))) as RGB
}

/** ffmpeg curves: a natural cubic through the points */
function curveOf(p: [number, number][]): (x: number) => number {
  const n = p.length, m = new Array<number>(n).fill(0), u = new Array<number>(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    const s = (p[i][0] - p[i - 1][0]) / (p[i + 1][0] - p[i - 1][0]), q = s * m[i - 1] + 2
    m[i] = (s - 1) / q
    const d = (p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]) - (p[i][1] - p[i - 1][1]) / (p[i][0] - p[i - 1][0])
    u[i] = (6 * d / (p[i + 1][0] - p[i - 1][0]) - s * u[i - 1]) / q
  }
  for (let i = n - 2; i >= 0; i--) m[i] = m[i] * m[i + 1] + u[i]
  return x => {
    let i = 0
    while (i < n - 2 && x > p[i + 1][0]) i++
    const h = p[i + 1][0] - p[i][0], a = (p[i + 1][0] - x) / h, b = 1 - a
    return clip01(a * p[i][1] + b * p[i + 1][1] + ((a ** 3 - a) * m[i] + (b ** 3 - b) * m[i + 1]) * h * h / 6)
  }
}

/** The steps as one sum, exactly as ffmpeg's filters do them */
function stepsOf(s: LookSteps): (c: RGB) => RGB {
  const all = s.curve && curveOf(s.curve), red = s.red && curveOf(s.red), blue = s.blue && curveOf(s.blue)
  const v = s.vibrance ?? 0, b = s.balance, e = s.eq
  const eqOf = (c: RGB): RGB => {
    if (!e) return c
    const co = e.c ?? 1, br = e.b ?? 0, sa = e.s ?? 1
    // (on the video's own levels: black at 16, white at 235)
    const y0 = luma(c), y = ((co * ((16 + 219 * y0) / 255 - 0.5) + 0.5 + br) * 255 - 16) / 219
    return [y + sa * (c[0] - y0), y + sa * (c[1] - y0), y + sa * (c[2] - y0)].map(clip01) as RGB
  }
  return c0 => {
    let c: RGB = [...c0]
    if (all) c = c.map(all) as RGB
    if (red) c[0] = red(c[0])
    if (blue) c[2] = blue(c[2])
    if (v) {
      const l = 0.212656 * c[0] + 0.715158 * c[1] + 0.072187 * c[2], k = 1 + v * (1 + Math.sign(v) * (Math.max(...c) - Math.min(...c)))
      c = c.map(x => clip01(mix(l, x, k))) as RGB
    }
    if (e?.first) c = eqOf(c)
    if (b) {
      const l = Math.max(...c) + Math.min(...c)
      const sh = clip01((0.333 - l) * 4 + 0.5) * 0.7, mi = clip01((l - 0.333) * 4 + 0.5) * clip01((1 - l - 0.333) * 4 + 0.5) * 0.7, hi = clip01((l + 0.333 - 1) * 4 + 0.5) * 0.7
      c = [c[0] + sh * (b.rs ?? 0) + mi * (b.rm ?? 0) + hi * (b.rh ?? 0), c[1] + sh * (b.gs ?? 0) + mi * (b.gm ?? 0) + hi * (b.gh ?? 0), c[2] + sh * (b.bs ?? 0) + mi * (b.bm ?? 0) + hi * (b.bh ?? 0)].map(clip01) as RGB
    }
    return e?.first ? c : eqOf(c)
  }
}

/** How much a colour is one skin has, 0-1: hue 20-75° in Lab (deep skin in cool daylight measured 25°), some colour but not much, any
 *  lightness from deep brown to fair */
export function skinness(l: RGB): number {
  const c = Math.hypot(l[1], l[2]), h = Math.atan2(l[2], l[1]) * 180 / Math.PI
  return smooth(4, 20, h) * (1 - smooth(68, 88, h)) * smooth(5, 11, c) * (1 - smooth(42, 60, c)) * smooth(6, 16, l[0])
}
/** Skin's colour may be turned and strengthened by this much, no more */
const SKIN_TURN = 5, SKIN_MORE = 1.18, SKIN_LESS = 0.8
/** A graded colour, held where skin would stop looking like skin. `hold` 0-1 */
function heldSkin(before: RGB, after: RGB, hold: number): RGB {
  if (hold <= 0) return after
  const a = lab(before), w = skinness(a)
  if (w <= 0) return after
  const b = lab(after), h0 = Math.atan2(a[2], a[1]), c0 = Math.hypot(a[1], a[2])
  let turn = Math.atan2(b[2], b[1]) - h0
  turn = Math.atan2(Math.sin(turn), Math.cos(turn))
  const most = SKIN_TURN * Math.PI / 180, h = h0 + Math.max(-most, Math.min(most, turn))
  const c = Math.max(c0 * SKIN_LESS, Math.min(c0 * SKIN_MORE, Math.hypot(b[1], b[2])))
  const k = w * hold
  return unlab([b[0], mix(b[1], c * Math.cos(h), k), mix(b[2], c * Math.sin(h), k)])
}

// ── A grade ──────────────────────────────────────────────────────────────────

/** Fine changes, each -100 to 100 (fade 0 to 100), 0 = nothing */
export interface Fine { exposure: number; contrast: number; warmth: number; tint: number; saturation: number; highlights: number; shadows: number; fade: number }
export const NO_FINE: Fine = { exposure: 0, contrast: 0, warmth: 0, tint: 0, saturation: 0, highlights: 0, shadows: 0, fade: 0 }
export const FINE_KEYS = Object.keys(NO_FINE) as (keyof Fine)[]
/** The colour of some pictures, in numbers: Lab middle and spread */
export interface Tone { mean: RGB; spread: RGB }
export interface Grade { look: string | null; /** 0-100 */ strength: number; fine?: Partial<Fine>; /** Take the colour of `to` for footage that looks like `from` */ match?: { from: Tone; to: Tone; name?: string } | null }

function fineOf(f: Fine): (c: RGB) => RGB {
  const ev = 2 ** (f.exposure / 100), wb = f.warmth / 100 * 0.16, gm = f.tint / 100 * 0.1, co = f.contrast / 100, sa = 1 + f.saturation / 100, hi = f.highlights / 100, sh = f.shadows / 100, fa = f.fade / 100
  const tone = (y: number) => {
    let v = y
    v += sh * 0.22 * (1 - smooth(0, 0.55, y)) * smooth(-0.1, 0.12, y) + hi * (hi > 0 ? 0.7 * smooth(0.4, 0.8, y) * (1 - y) : 0.2 * smooth(0.45, 0.95, y))
    if (co) { const d = v - 0.45, u = d / (d < 0 ? 0.45 : 0.55); v += co * 0.45 * d * (1 - u * u) }
    return 0.12 * fa + v * (1 - 0.18 * fa)
  }
  return c0 => {
    // (light and its colour, in linear light; what would clip is rolled off)
    const gain: RGB = [ev * (1 + wb), ev * (1 - gm), ev * (1 - wb)]
    const c = c0.map((v, i) => { const x = toLin(v) * gain[i]; return toGam(x <= 0.7 ? x : 0.7 + 0.3 * (1 - Math.exp(-(x - 0.7) / 0.3)) * (gain[i] > 1 ? 1 : 1 / (1 - Math.exp(-1)))) }) as RGB
    const y = luma(c), d = tone(clip01(y))
    return c.map(v => clip01(d + (v - y) * sa * (y > 0.02 ? Math.min(1.6, mix(1, d / y, 0.5)) : 1))) as RGB
  }
}

/** Match: the footage's own colours moved to the reference's middle and spread, by as much as still looks natural */
function matchOf(m: { from: Tone; to: Tone }): (c: RGB) => RGB {
  const k = ([0, 1, 2] as const).map(i => Math.max(0.7, Math.min(1.4, m.to.spread[i] / Math.max(1, m.from.spread[i]))))
  const most = [14, 14, 18], d = ([0, 1, 2] as const).map(i => Math.max(-most[i], Math.min(most[i], (m.to.mean[i] - m.from.mean[i]) * 0.8)))
  return c => {
    const l = lab(c)
    // (black stays black and white stays white)
    const ends = smooth(0, 18, l[0]) * (1 - smooth(86, 100, l[0]))
    const L = l[0] + ((l[0] - m.from.mean[0]) * (k[0] - 1) + d[0]) * ends
    return unlab([Math.max(0, Math.min(100, L)), l[1] + ((l[1] - m.from.mean[1]) * (k[1] - 1) + d[1]) * ends, l[2] + ((l[2] - m.from.mean[2]) * (k[2] - 1) + d[2]) * ends])
  }
}

/** Points along each side of a grade's table, and of an enhancement's (python/look_read.py) */
export const TABLE_N = 33, ENHANCE_N = 17

/** What a grade does to one colour (sRGB 0-1) */
export function gradeColour(g: Grade): (c: RGB) => RGB {
  const look = lookOf(g.look), run = look && stepsOf(look.steps), s = clip01((g.strength ?? 100) / 100), push = look?.push ?? 1
  const match = g.match ? matchOf(g.match) : null
  const fine = { ...NO_FINE, ...g.fine }, own = FINE_KEYS.some(k => fine[k]) ? fineOf(fine) : null
  return c0 => {
    let c = c0
    if (match) c = heldSkin(c, match(c), 0.8)
    if (run && s) { const b = c, d = heldSkin(b, run(b).map((v, i) => clip01(b[i] + (v - b[i]) * push)) as RGB, look.skin); c = d.map((v, i) => mix(b[i], v, s)) as RGB }
    return own ? own(c) : c
  }
}
/** Whether a grade changes anything */
export const gradeIsOn = (g: Grade | null | undefined): g is Grade => !!g && ((!!lookOf(g.look) && g.strength > 0) || !!g.match || FINE_KEYS.some(k => g.fine?.[k]))

/** A grade as a table n×n×n×3, red fastest (as a .cube and a WebGL 3D texture want it) */
export function gradeTable(g: Grade, n = TABLE_N): Float32Array {
  const f = gradeColour(g), out = new Float32Array(n * n * n * 3)
  let i = 0
  for (let b = 0; b < n; b++) for (let gr = 0; gr < n; gr++) for (let r = 0; r < n; r++) {
    const c = f([r / (n - 1), gr / (n - 1), b / (n - 1)])
    out[i++] = c[0]; out[i++] = c[1]; out[i++] = c[2]
  }
  return out
}
/** A colour through a table (between its points on straight lines, as the shader and ffmpeg's interp=trilinear) */
export function through(t: Float32Array, n: number, c: RGB): RGB {
  const p = c.map(v => clip01(v) * (n - 1)), a = p.map(v => Math.min(n - 2, Math.floor(v))), d = p.map((v, i) => v - a[i])
  return ([0, 1, 2] as const).map(k => {
    let s = 0
    for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      s += t[(((a[2] + z) * n + a[1] + y) * n + a[0] + x) * 3 + k] * (x ? d[0] : 1 - d[0]) * (y ? d[1] : 1 - d[1]) * (z ? d[2] : 1 - d[2])
    }
    return s
  }) as RGB
}
/** A table as a .cube file, for ffmpeg's lut3d */
export function cubeFile(t: Float32Array, n: number): string {
  const rows = [`LUT_3D_SIZE ${n}`]
  for (let i = 0; i < t.length; i += 3) rows.push(`${t[i].toFixed(5)} ${t[i + 1].toFixed(5)} ${t[i + 2].toFixed(5)}`)
  return rows.join('\n') + '\n'
}

// ── A clip's look (clips.look) and its footage's measurements (clips.look_read) ──────────────────

export type Strength = 'light' | 'normal' | 'strong'
export const STRENGTHS: Record<Strength, number> = { light: 0.55, normal: 1, strong: 1.35 }
/** What enhancing can do, in the order it is done */
export const ENHANCE_STEPS = ['steady', 'grain', 'sharp', 'cast', 'light', 'depth'] as const
export type EnhanceStepId = (typeof ENHANCE_STEPS)[number]
/** `anyway`: steps asked for although nothing was found for them: they do a little everywhere, not only where something was found */
export interface EnhanceChoice { strength: Strength; steps: EnhanceStepId[]; anyway: EnhanceStepId[] }
/** `parts`: moments of the source video (ms) with their own choice. A key left out: as the whole clip; null: none there */
export interface ClipLook { enhance: EnhanceChoice | null; grade: Grade | null; parts: { a: number; b: number; enhance?: EnhanceChoice | null; grade?: Grade | null }[]; /** What was made with each tool, to step back and forward through; never drawn */ trail?: { enhance?: Trail<EnhanceChoice>; grade?: Trail<Grade> } }
/** Oldest first. `at`: the version the clip has (0: none of them, as filmed) */
export interface Trail<T> { at: number; made: Version<T>[] }
export interface Version<T> { name: string; all: T | null; parts: { a: number; b: number; on: T | null }[] }
export const NO_LOOK: ClipLook = { enhance: null, grade: null, parts: [] }

export type Fault = 'dark' | 'washed' | 'yellow' | 'orange' | 'green' | 'blue' | 'pink' | 'noise' | 'soft'
/** One kind of shot (all shots filmed alike share one, so the picture never jumps between them) */
export interface ReadKind { faults: Fault[]; /** 17³ colours, bytes, base64; null: nothing to put right */ cast: string | null; light: string | null; depth: string | null; /** Grain, grey levels (0: none to take out) */ noise: number; /** 0-1 */ sharpen: number }
/** The small move that holds each picture still: [across, down (parts of the width / height), turned (radians)] × 1e5, `fps` a second from `a` */
export interface ReadSteady { zoom: number; fps: number; path: [number, number, number][]; /** The camera shakes, and it shows */ shaky: boolean }
export interface ReadShot { a: number; b: number; kind: number; steady: ReadSteady | null }
/** `mild`: what a step does where nothing was found, when asked for all the same */
export interface LookRead { v: 2; start_ms: number; end_ms: number; mild: Record<'cast' | 'light' | 'depth', string | null>; kinds: ReadKind[]; shots: ReadShot[] }

const num = (v: unknown, a: number, b: number, d: number) => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : d }
const tone = (v: unknown): Tone | null => {
  const t = v as Tone | null, three = (x: unknown, a: number, b: number) => Array.isArray(x) && x.length === 3 && x.every(n => typeof n === 'number' && Number.isFinite(n)) ? x.map(n => Math.max(a, Math.min(b, n))) as RGB : null
  const mean = three(t?.mean, -128, 128), spread = three(t?.spread, 0, 128)
  return mean && spread ? { mean, spread } : null
}
function cleanEnhance(v: unknown): EnhanceChoice | null {
  if (!v || typeof v !== 'object') return null
  const e = v as EnhanceChoice
  const steps = ENHANCE_STEPS.filter(s => Array.isArray(e.steps) && e.steps.includes(s))
  return steps.length ? { strength: e.strength in STRENGTHS ? e.strength : 'normal', steps, anyway: steps.filter(s => Array.isArray(e.anyway) && e.anyway.includes(s)) } : null
}
export function cleanGrade(v: unknown): Grade | null {
  if (!v || typeof v !== 'object') return null
  const g = v as Grade, fine: Partial<Fine> = {}
  for (const k of FINE_KEYS) { const n = Math.round(num(g.fine?.[k], k === 'fade' ? 0 : -100, 100, 0)); if (n) fine[k] = n }
  const from = tone(g.match?.from), to = tone(g.match?.to)
  const out: Grade = { look: lookOf(g.look)?.id ?? null, strength: Math.round(num(g.strength, 0, 100, 100)), ...(Object.keys(fine).length ? { fine } : {}),
    ...(from && to ? { match: { from, to, ...(typeof g.match?.name === 'string' ? { name: g.match.name.slice(0, 80) } : {}) } } : {}) }
  return gradeIsOn(out) ? out : null
}
/** Versions kept of each tool: the last ones */
const VERSIONS = 20
const span = (p: { a?: unknown; b?: unknown } | null | undefined): { a: number; b: number } | null => { const a = Math.round(num(p?.a, 0, 1e9, -1)), b = Math.round(num(p?.b, 0, 1e9, -1)); return a < 0 || b <= a ? null : { a, b } }
function cleanTrail<T>(v: unknown, clean: (x: unknown) => T | null): Trail<T> | null {
  const t = v as Trail<T> | null
  if (!t || !Array.isArray(t.made) || !t.made.length) return null
  const lost = Math.max(0, t.made.length - VERSIONS)
  const made = t.made.slice(lost).map(m => ({ name: String(m?.name ?? '').slice(0, 80), all: clean(m?.all), parts: (Array.isArray(m?.parts) ? m.parts : []).slice(0, 200).flatMap(p => { const s = span(p); return s ? [{ ...s, on: clean(p.on) }] : [] }) }))
  return { at: Math.max(0, Math.min(made.length, Math.round(num(t.at, 0, 1e6, 0)) - lost)), made }
}
/** A look as sent or saved, made safe; null: none (nothing kept) */
export function cleanLook(v: unknown): ClipLook | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const l = v as ClipLook
  const parts = (Array.isArray(l.parts) ? l.parts : []).slice(0, 200).flatMap(p => {
    const s = span(p)
    if (!s) return []
    const out: ClipLook['parts'][number] = s
    if (p.enhance !== undefined) out.enhance = cleanEnhance(p.enhance)
    if (p.grade !== undefined) out.grade = cleanGrade(p.grade)
    return out.enhance === undefined && out.grade === undefined ? [] : [out]
  })
  const te = cleanTrail(l.trail?.enhance, cleanEnhance), tg = cleanTrail(l.trail?.grade, cleanGrade)
  const out: ClipLook = { enhance: cleanEnhance(l.enhance), grade: cleanGrade(l.grade), parts, ...(te || tg ? { trail: { ...(te ? { enhance: te } : {}), ...(tg ? { grade: tg } : {}) } } : {}) }
  return out.enhance || out.grade || out.trail || parts.some(p => p.enhance || p.grade) ? out : null
}
/** What is on at a moment of the source video (ms). A part put later wins */
export function lookAt(l: ClipLook, ms: number): { enhance: EnhanceChoice | null; grade: Grade | null } {
  let enhance = l.enhance, grade = l.grade
  for (const p of l.parts) if (ms >= p.a && ms < p.b) { if (p.enhance !== undefined) enhance = p.enhance; if (p.grade !== undefined) grade = p.grade }
  return { enhance, grade }
}

/** The tables an enhancement lays on a kind of shot, in order */
export const enhanceTables = (r: LookRead, k: ReadKind, e: EnhanceChoice): string[] =>
  (['cast', 'light', 'depth'] as const).flatMap(s => (e.steps.includes(s) ? k[s] ?? (e.anyway.includes(s) ? r.mild[s] : null) ?? [] : []))
/** …as one table at a strength: between the picture as it is and what was measured (strong: a third further) */
export function enhanceTable(tables: string[], strength: Strength): Float32Array {
  const n = ENHANCE_N, k = STRENGTHS[strength], own = new Float32Array(n * n * n * 3)
  let i = 0
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) for (const v of [r, g, b]) own[i++] = v / (n - 1)
  let out: Float32Array | null = null
  for (const b64 of tables) {
    const raw = atob(b64)
    if (raw.length !== own.length) throw new Error('a broken enhancement table')
    const t = own.map((v, j) => clip01(v + (raw.charCodeAt(j) / 255 - v) * k)), last: Float32Array | null = out
    out = t
    if (last) { out = new Float32Array(t.length); for (let j = 0; j < t.length; j += 3) out.set(through(t, n, [last[j], last[j + 1], last[j + 2]]), j) }
  }
  return out ?? own
}
/** Taking the grain out, and sharpening, at a strength */
export const noiseAt = (kind: ReadKind, e: EnhanceChoice) => (e.steps.includes('grain') ? Math.min(8, (kind.noise || (e.anyway.includes('grain') ? 2 : 0)) * STRENGTHS[e.strength]) : 0)
export const sharpenAt = (kind: ReadKind, e: EnhanceChoice) => (e.steps.includes('sharp') ? Math.min(0.6, (kind.sharpen || (e.anyway.includes('sharp') ? 0.25 : 0)) * STRENGTHS[e.strength]) : 0)
/** Whether a shot is held still */
export const holds = (s: ReadShot, e: EnhanceChoice) => !!s.steady && e.steps.includes('steady') && (s.steady.shaky || e.anyway.includes('steady'))

/** The shot at a moment (ms of the source) */
export const shotAt = (r: LookRead | null | undefined, ms: number): ReadShot | null => r?.shots.find(s => ms >= s.a && ms < s.b) ?? null
/** The held-still move at a moment, or null */
export function steadyAt(s: ReadShot | null, ms: number): { zoom: number; x: number; y: number; turn: number } | null {
  const st = s?.steady
  if (!st || !s || !st.path.length) return null
  const f = Math.max(0, Math.min(st.path.length - 1, (ms - s.a) / 1000 * st.fps)), i = Math.min(st.path.length - 1, Math.floor(f)), j = Math.min(st.path.length - 1, i + 1), d = f - i
  const at = (k: 0 | 1 | 2) => mix(st.path[i][k], st.path[j][k], d) / 1e5
  return { zoom: st.zoom, x: at(0), y: at(1), turn: at(2) }
}

/** The stretches of [from, to] where the look is the same: the export draws each */
export function lookSpans(l: ClipLook, from: number, to: number): { a: number; b: number; enhance: EnhanceChoice | null; grade: Grade | null }[] {
  const at = [...new Set([from, to, ...l.parts.flatMap(p => [p.a, p.b])])].filter(t => t >= from && t <= to).sort((x, y) => x - y)
  return at.slice(1).map((b, i) => ({ a: at[i], b, ...lookAt(l, at[i]) }))
}

const CASTS = ['yellow', 'orange', 'green', 'blue', 'pink'] as const
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const aCast = (c: string) => `${c === 'orange' ? 'an' : 'a'} ${c} cast`
/** What each step found in [from, to]: in how many shots */
function found(r: LookRead, from: number, to: number) {
  const shots = r.shots.filter(s => s.b > from && s.a < to), n = (f: (s: ReadShot) => boolean) => shots.filter(f).length, has = (x: Fault) => n(s => r.kinds[s.kind].faults.includes(x))
  const casts = CASTS.flatMap(c => { const k = has(c); return k ? [{ c, k }] : [] }), shaky = shots.filter(s => s.steady?.shaky)
  const count: Record<EnhanceStepId, number> = { steady: shaky.length, grain: has('noise'), sharp: has('soft'), cast: casts.reduce((x, c) => x + c.k, 0), light: has('dark'), depth: has('washed') }
  return { shots, many: shots.length > 1, casts, shaky, n: count }
}
/** These steps as a choice: the ones nothing was found for are done all the same */
export function enhanceWith(r: LookRead, from: number, to: number, steps: string[], strength: string): EnhanceChoice | null {
  const f = found(r, from, to)
  return cleanEnhance({ strength, steps, anyway: ENHANCE_STEPS.filter(s => !f.n[s]) })
}
/** Every step for the panel: its name, whether it is suggested, and why (or why not) */
export function enhanceSteps(r: LookRead, from: number, to: number): { id: EnhanceStepId; name: string; says: string; suggested: boolean; why: string }[] {
  const f = found(r, from, to), of = (n: number, one: string, many: string) => (f.many ? `${n} of ${f.shots.length} shots ${n === 1 ? one : many}.` : `The picture ${one}.`)
  const edge = Math.max(1, ...f.shaky.map(s => Math.round((1 - 1 / s.steady!.zoom) * 50)))
  const row = (id: EnhanceStepId, name: string, says: string, yes: string, no: string) => ({ id, name, says, suggested: f.n[id] > 0, why: f.n[id] ? yes : no })
  return [
    row('light', 'Brighten', 'Lifts dark shots. Faces are never lit too far.', of(f.n.light, 'is dark', 'are dark'), 'The light is good as it is.'),
    row('depth', 'Put depth back', 'Real blacks and whites for a flat, washed-out picture.', of(f.n.depth, 'is washed out', 'are washed out'), 'The picture has its depth already.'),
    row('cast', 'Fix the colour', 'Takes out the colour of the light, so white is white.', f.casts.map(c => of(c.k, `has ${aCast(c.c)}`, `have ${aCast(c.c)}`)).join(' '), 'White things already look white.'),
    row('grain', 'Clean the grain', 'Takes out the dancing dots of a dark room. It shows in the exported video.', of(f.n.grain, 'is grainy', 'are grainy'), 'There is no grain to see.'),
    row('sharp', 'Sharpen', 'A little crisper. Skin stays as it is.', of(f.n.sharp, 'is a little soft', 'are a little soft'), 'The picture is sharp already.'),
    row('steady', 'Hold it steady', 'Takes the shake of the hand out. It cuts a little off each edge.', `${of(f.n.steady, 'shakes', 'shake')} This cuts up to ${edge}% off each edge.`, 'The camera does not shake.'),
  ]
}
/** What the enhancement did to the shots inside [from, to], in plain words, from the measurements; '' = nothing needed */
export function whatWasDone(r: LookRead, e: EnhanceChoice, from: number, to: number): string {
  const { shots, many, casts, n } = found(r, from, to), of = (k: number) => (many ? plural(k, 'shot') : 'the shot'), on = (s: EnhanceStepId) => e.steps.includes(s) && n[s] > 0
  const out: string[] = []
  if (on('light')) out.push(many ? `brightened ${plural(n.light, 'dark shot')}` : 'brightened a dark shot')
  if (on('depth')) out.push(many ? `put depth back in ${plural(n.depth, 'washed-out shot')}` : 'put depth back in a washed-out shot')
  if (on('cast')) for (const { c, k } of casts) out.push(`removed ${aCast(c)}${many ? ` from ${plural(k, 'shot')}` : ''}`)
  if (on('grain')) out.push(`cleaned the grain in ${of(n.grain)}`)
  if (on('sharp')) out.push(`sharpened ${many ? plural(n.sharp, 'soft shot') : 'a soft shot'} a little`)
  if (on('steady')) out.push(`steadied ${of(n.steady)}`)
  const extra: Record<EnhanceStepId, string> = { light: 'a little brighter', depth: 'a little more depth', cast: 'colours nearer to neutral', grain: 'a little smoother', sharp: 'a little sharper', steady: 'held steady' }
  // (asked for, and there is something it can do)
  const asked = ENHANCE_STEPS.filter(s => e.anyway.includes(s) && !n[s] && (s !== 'cast' || r.mild.cast) && (s !== 'steady' || shots.some(x => x.steady))).map(s => extra[s])
  return [out.length ? `${cap(out.join(', '))}.` : '', asked.length ? `As you asked: ${asked.join(', ')}.` : ''].filter(Boolean).join(' ')
}

// ── What was made, step by step (the panels' "Your changes") ─────────────────

type Tool = 'enhance' | 'grade'
type On<K extends Tool> = K extends 'enhance' ? EnhanceChoice : Grade
/** The clip's look with a tool at one of its versions (0: as filmed); the other tool stays */
export function goTo(look: ClipLook | null, tool: Tool, at: number): ClipLook | null {
  const l = look ?? NO_LOOK, t = l.trail?.[tool]
  if (!t) return look
  const to = Math.max(0, Math.min(t.made.length, at)), v = to ? t.made[to - 1] : null
  const parts = l.parts.map(p => { const q = { ...p }; delete q[tool]; return q })
  for (const p of v?.parts ?? []) { const own = parts.find(x => x.a === p.a && x.b === p.b); if (own) Object.assign(own, { [tool]: p.on }); else parts.push({ a: p.a, b: p.b, [tool]: p.on }) }
  return cleanLook({ ...l, [tool]: v?.all ?? null, parts, trail: { ...l.trail, [tool]: { ...t, at: to } } })
}
/** `next` (the look just changed with a tool) with that change kept as a version. `same`: a slider still being moved, its version goes on */
export function keepVersion<K extends Tool>(next: ClipLook | null, tool: K, name: string, same = false): ClipLook | null {
  const l = next ?? NO_LOOK, t = l.trail?.[tool] as Trail<On<K>> | undefined, before = t?.made.slice(0, t.at) ?? []
  const v = { name, all: l[tool] as On<K> | null, parts: l.parts.flatMap(p => (p[tool] !== undefined ? [{ a: p.a, b: p.b, on: p[tool] as On<K> | null }] : [])) }
  if (same && before[before.length - 1]?.name === name) before.pop()
  return cleanLook({ ...l, trail: { ...l.trail, [tool]: { at: before.length + 1, made: [...before, v] } } })
}

// ── Colour measured from pictures: Match and Suggest ─────────────────────────

export interface Measured extends Tone { /** Lightness at the 2nd, 50th and 98th hundredth */ low: number; mid: number; high: number; /** Middle strength of colour */ colour: number; /** Share of the picture that looks like skin */ skin: number }
/** Pictures (RGBA bytes, small ones will do) in numbers */
export function measureColours(pics: { data: ArrayLike<number> }[]): Measured | null {
  const px: RGB[] = []
  const total = pics.reduce((n, p) => n + p.data.length / 4, 0), every = Math.max(1, Math.floor(total / 12_000))
  let i = 0
  for (const p of pics) for (let k = 0; k < p.data.length; k += 4) if (i++ % every === 0) px.push(lab([p.data[k] / 255, p.data[k + 1] / 255, p.data[k + 2] / 255]))
  if (px.length < 50) return null
  const mean = ([0, 1, 2] as const).map(c => px.reduce((s, p) => s + p[c], 0) / px.length) as RGB
  const spread = ([0, 1, 2] as const).map(c => Math.sqrt(px.reduce((s, p) => s + (p[c] - mean[c]) ** 2, 0) / px.length)) as RGB
  const L = px.map(p => p[0]).sort((a, b) => a - b), q = (f: number) => L[Math.min(L.length - 1, Math.floor(f * L.length))]
  const ch = px.map(p => Math.hypot(p[1], p[2])).sort((a, b) => a - b)
  return { mean, spread, low: q(0.02), mid: q(0.5), high: q(0.98), colour: ch[ch.length >> 1], skin: px.filter(p => skinness(p) > 0.5).length / px.length }
}

/** Two or three looks for footage like this, each with why, from the measurements alone */
export function suggestLooks(m: Measured): { look: string; why: string }[] {
  const warm = m.mean[2], out: { look: string; why: string; score: number }[] = []
  const add = (look: string, score: number, why: string) => { if (score > 0) out.push({ look, why, score }) }
  const dark = m.mid < 32, flat = m.high - m.low < 62, dull = m.colour < 9
  if (dark) {
    add('reel_night', 3 + (m.high > 70 ? 1 : 0), 'It is dark with bright spots: this keeps the blacks deep and lets the lights glow.')
    add('moody_dark', 2.4, 'The light is low already: cooler shadows make that look meant.')
  } else {
    add('reel_grey', dull ? 3 + (warm < 4 ? 0.6 : 0) : 0, 'There is little colour in it: this brings out what there is.')
    add('reel_gold', warm > 9 ? 2.6 : 0, 'The light is warm: this takes it to evening sun.')
    add('vivid', !dull && m.colour > 16 ? 2.5 : 0, 'It is full of colour: this makes it pop and leaves skin alone.')
    add('pastel', m.mid > 62 ? 2.3 : 0, 'It is bright and airy already.')
  }
  add('reel_warm', m.skin > 0.08 && warm < 9 && !dark ? 2.5 : 0, 'Someone is on screen in cool light: a little warmth flatters skin.')
  add('cinema', flat ? 2.7 : 1.9, flat ? 'It is a little flat: this adds depth, with teal in the shadows.' : 'Teal shadows set the subject off from the background.')
  add('reel', 1.5, 'A safe choice: depth and true colour, nothing pushed.')
  return out.sort((a, b) => b.score - a.score).slice(0, 3).map(({ look, why }) => ({ look, why }))
}
