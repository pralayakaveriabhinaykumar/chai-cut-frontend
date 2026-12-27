// Copy of mobileR src/editor/subedit/frame.ts @ f258f53 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import type { FBox, ViewLayout } from './types'

/**
 * Framing: where each box of a layout sits on the clip, and a smooth crop path for it that never
 * lets its person out. The path is planned over the whole section at once (the future is known):
 * each frame has a corridor of crop positions that keep the face inside with room around it; the
 * path is smoothed and pushed back into the corridor again and again until it is both smooth and
 * inside. The crop zooms out on its own (ahead of time) when the person moves fast or comes close.
 */

/** Boxes of each layout on the clip's canvas (fractions). Portrait clips stack; landscape ones sit side by side. */
export function slotRects(layout: ViewLayout, canvasAR: number, bandAR = 4 / 3): FBox[] {
  const portrait = canvasAR <= 1
  switch (layout) {
    case 'split': return portrait ? [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }] : [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }]
    case 'trio': return portrait
      ? [0, 1, 2].map((i) => ({ x: 0, y: i / 3, w: 1, h: 1 / 3 }))
      : [0, 1, 2].map((i) => ({ x: i / 3, y: 0, w: 1 / 3, h: 1 }))
    case 'wide': {
      // A band across the clip at the group's shape; the rest is a blurred copy of the shot
      const h = Math.min(1, canvasAR / bandAR)
      const w = Math.min(1, (bandAR * h) / canvasAR)
      return [{ x: (1 - w) / 2, y: (1 - h) / 2, w, h }]
    }
    default: return [{ x: 0, y: 0, w: 1, h: 1 }]
  }
}

/** A box's shape in pixels (width / height), for a canvas of aspect canvasAR */
export const rectAR = (r: FBox, canvasAR: number) => (r.w * canvasAR) / r.h

/** How tight a single person's crop is: crop height over face height */
const TIGHT: Record<ViewLayout, number> = { vertical: 4.6, split: 3.4, trio: 2.9, wide: 3.2 }
/** Room kept round the face inside the crop (share of the crop's width / height) */
const SIDE = 0.12, TOP = 0.05, BELOW = 0.12
/**
 * The face at most this share of the crop's height (so a close face zooms the crop out). Boxes of trio are
 * short, so tighter — but never so tight the head can't fit: hair (HAIR) plus air above it plus the chin's room
 * below must still fit, or the crop shaves the hair (measured 2026-12-03: at 0.62, 55 % of trio frames did)
 */
const MAX_FACE: Record<ViewLayout, number> = { vertical: 0.42, split: 0.45, trio: 0.5, wide: 0.42 }
/**
 * The top of the head (the hair) above the face box, in face heights. Vision's face box runs from the brows
 * to the chin; measured 2026-12-03 with Apple's person masks on 92 faces: the hair reaches 0.55 above it
 * (median), under 0.73 for 90 %. Framing is of the head, not the face box.
 */
export const HAIR = 0.6
/** Air kept above the hair (share of the crop's height): a medium close-up's headroom */
const AIR = 0.06

/** Can a crop of height h hold this face's whole head with air above and room below the chin? */
const headFits = (f: FBox, h: number) => f.h * (1 + HAIR) + (AIR + BELOW) * h <= h

/** Detection wobble taken out of the face track before framing (the checker still uses the raw faces) */
function steady(faces: FBox[], fps: number): FBox[] {
  const sig = Math.max(1, fps * 0.12)
  const xs = smooth(faces.map((f) => f.x + f.w / 2), sig), ys = smooth(faces.map((f) => f.y + f.h / 2), sig)
  const ws = smooth(faces.map((f) => f.w), sig * 2), hs = smooth(faces.map((f) => f.h), sig * 2)
  return faces.map((_, i) => ({ x: xs[i] - ws[i] / 2, y: ys[i] - hs[i] / 2, w: ws[i], h: hs[i] }))
}

/**
 * A person's room at each frame, so their box doesn't show the others: across the picture (lo–hi) from
 * those beside them, and down it (top–bottom) from those above or below (a video call's tiles)
 */
export interface Room { lo: number[]; hi: number[]; top: number[]; bottom: number[] }

/** Gaussian smoothing (zero-phase: no lag), sigma in frames */
export function smooth(v: number[], sigma: number): number[] {
  if (sigma <= 0 || v.length < 3) return [...v]
  const r = Math.ceil(sigma * 2.5)
  const w = Array.from({ length: 2 * r + 1 }, (_, k) => Math.exp(-((k - r) ** 2) / (2 * sigma * sigma)))
  return v.map((_, i) => {
    let s = 0, ws = 0
    for (let k = -r; k <= r; k++) {
      const j = Math.min(v.length - 1, Math.max(0, i + k))
      s += v[j] * w[k + r]; ws += w[k + r]
    }
    return s / ws
  })
}

const rollingMax = (v: number[], r: number) => v.map((_, i) => Math.max(...v.slice(Math.max(0, i - r), Math.min(v.length, i + r + 1))))

/** A path inside [lo, hi] at every frame, as smooth as the corridor allows */
export function corridorPath(target: number[], lo: number[], hi: number[], sigma: number, rounds = 40): number[] {
  const fix = (v: number[]) => v.map((x, i) => (lo[i] > hi[i] ? (lo[i] + hi[i]) / 2 : Math.min(hi[i], Math.max(lo[i], x))))
  let p = fix(target)
  for (let k = 0; k < rounds; k++) p = fix(smooth(p, sigma))
  return p
}

/**
 * One person's crop through a section. faces: their box at each frame (null where unknown: held from
 * the nearest known). slotAR: the box's pixel shape; sa: the source's (width / height).
 */
export function followPath(faces: (FBox | null)[], layout: ViewLayout, slotAR: number, sa: number, fps: number, looser = 1, room?: Room, least = 0): FBox[] {
  // The face jumping across the picture in one frame (a cut the colour check missed, or the crop handing
  // over to someone else): the crop cuts with it — each side planned on its own — rather than gliding
  const held0 = fillHeld(faces)
  if (!held0) return []
  const jumps = jumpsIn(held0)
  if (jumps.length) {
    const out: FBox[] = []
    let from = 0
    for (const j of [...jumps, faces.length]) {
      const part = (k0: number, k1: number) => faces.slice(k0, k1).map((f, k) => f ?? held0[k0 + k])
      const sub = room ? { lo: room.lo.slice(from, j), hi: room.hi.slice(from, j), top: room.top.slice(from, j), bottom: room.bottom.slice(from, j) } : undefined
      out.push(...followSmooth(part(from, j), layout, slotAR, sa, fps, looser, sub, least))
      from = j
    }
    return out
  }
  return followSmooth(faces, layout, slotAR, sa, fps, looser, room, least)
}

/** Frames where the face is suddenly far from where it was (more than its own width plus a tenth of the picture) */
export function jumpsIn(faces: FBox[]): number[] {
  const out: number[] = []
  for (let i = 1; i < faces.length; i++) {
    const a = faces[i - 1], b = faces[i]
    if (Math.abs(b.x + b.w / 2 - (a.x + a.w / 2)) > Math.max(a.w, b.w) + 0.1 && i - (out[out.length - 1] ?? 0) >= 3) out.push(i)
  }
  return out
}

function followSmooth(faces: (FBox | null)[], layout: ViewLayout, slotAR: number, sa: number, fps: number, looser = 1, room?: Room, least = 0): FBox[] {
  const n = faces.length
  const held = fillHeld(faces)
  if (!held) return []
  // Aim at the steady face; keep both it and the face as seen inside (so filtering can never cut it off)
  const aim = steady(held, fps)
  const known = aim.map((f, i) => union([f, held[i]]))
  // The crop's height (source fractions): a steady zoom for the section, out where it must be
  const hMax = Math.min(1, sa / slotAR)  // the crop's width can't pass the picture's
  const base = Math.min(hMax, Math.max(0.18, least, medianOf(known.map((f) => f.h)) * TIGHT[layout] * looser))
  const win = Math.max(1, Math.round(fps * 1.0))
  const need = known.map((f, i) => {
    // The face (with room) must fit, and where they move fast the crop must hold their whole movement
    let fit = Math.max(f.h / MAX_FACE[layout], ((f.w * (1 + 2 * SIDE + 0.1)) * sa) / slotAR)
    let minX = Infinity, maxX = -Infinity
    for (let k = Math.max(0, i - win); k <= Math.min(n - 1, i + win); k++) { minX = Math.min(minX, known[k].x); maxX = Math.max(maxX, known[k].x + known[k].w) }
    // (in a box of their own, only as far as their room allows: the neighbours stay out)
    const roomH = room ? Math.min(((room.hi[i] - room.lo[i]) * sa) / slotAR, room.bottom[i] - room.top[i]) : Infinity
    const moving = Math.min(roomH, (((maxX - minX) / 0.8) * sa) / slotAR)
    fit = Math.max(fit, moving)
    return Math.min(hMax, Math.max(fit, Math.min(base, roomH)))
  })
  // Zoom out a little ahead of when it's needed, and come back gently
  const h = smooth(rollingMax(need, Math.round(fps * 0.6)), fps * 0.5).map((v, i) => Math.min(hMax, Math.max(need[i], v)))
  const w = h.map((v) => Math.min(1, (v * slotAR) / sa))

  // Across: the face's middle, kept inside with room on each side
  const tx = operator(aim.map((f) => f.x + f.w / 2), fps)
  const loX = softEdge(known.map((f, i) => Math.max(w[i] / 2, f.x + f.w + SIDE * w[i] - w[i] / 2, room ? room.lo[i] + w[i] / 2 : 0)), w.map((v) => SIDE * v), fps, 'lo')
  const hiX = softEdge(known.map((f, i) => Math.min(1 - w[i] / 2, f.x - SIDE * w[i] + w[i] / 2, room ? room.hi[i] - w[i] / 2 : 1)), w.map((v) => SIDE * v), fps, 'hi')
  const cx = corridorPath(tx, loX, hiX, fps * 0.25)
  // Down: the head, not the face box — the hair a little under the crop's top (air above it), shoulders below.
  // A crop too short for the whole head (a close-up the picture can't widen) cuts cleanly through the
  // forehead instead: never just over the hair, which reads as a mistake.
  const topAt = (f: FBox, hi: number) => (headFits(f, hi) ? f.y - HAIR * f.h - AIR * hi : f.y - TOP * hi)
  const ty = operator(aim.map((f, i) => topAt(f, h[i]) + h[i] / 2), fps)
  const loY = softEdge(known.map((f, i) => Math.max(h[i] / 2, f.y + f.h + BELOW * h[i] - h[i] / 2, room ? room.top[i] + h[i] / 2 : 0)), h.map((v) => BELOW * v), fps, 'lo')
  // (the hair is held inside wherever the head fits; else at least the face box with a little room)
  const hiY = softEdge(known.map((f, i) => Math.min(1 - h[i] / 2, (headFits(f, h[i]) ? f.y - HAIR * f.h : f.y - TOP * h[i]) + h[i] / 2, room ? room.bottom[i] - h[i] / 2 : 1)), h.map((v) => TOP * v), fps, 'hi')
  const cy = corridorPath(ty, loY, hiY, fps * 0.25)

  return cx.map((x, i) => clampBox({ x: x - w[i] / 2, y: cy[i] - h[i] / 2, w: w[i], h: h[i] }))
}

/**
 * A corridor edge with its corners rounded (so the crop never jerks against it), using at most 80%
 * of the room kept round the face: however fast the face moves, it stays inside the crop.
 */
function softEdge(edge: number[], room: number[], fps: number, side: 'lo' | 'hi'): number[] {
  return smooth(edge, fps * 0.125).map((v, i) => (side === 'lo' ? Math.max(v, edge[i] - room[i] * 0.8) : Math.min(v, edge[i] + room[i] * 0.8)))
}

/**
 * Where a good camera operator would aim: slow and steady while the person is still or drifting
 * (small moves ignored), close behind them while they move fast — never a sudden start or stop.
 * A slow (0.8 s) and a quick (0.2 s) follow, blended by how fast they're going.
 */
function operator(v: number[], fps: number): number[] {
  const slow = smooth(v, fps * 0.8), quick = smooth(v, fps * 0.2)
  const speed = quick.map((x, i) => Math.abs(x - quick[Math.max(0, i - 1)]) * fps)  // picture widths a second
  const mix = smooth(speed.map((s) => Math.min(1, Math.max(0, (s - 0.05) / 0.25))), fps * 0.4)
  return slow.map((s, i) => s + (quick[i] - s) * mix[i])
}

/** Held in the middle: the face's centre at most this share of the crop's width off the crop's centre */
export const CENTRE_BAND = 0.05

/**
 * A crop path moved across so its person stays in the middle of it (within CENTRE_BAND of the crop's width), as smoothly
 * as that allows; against the picture's edge, as near the middle as the picture lets it. The crop's size and its place up
 * and down are kept. faces: the person's face at each frame (null where unknown: held from the nearest known).
 */
export function centred(path: FBox[], faces: (FBox | null)[], fps: number): FBox[] {
  const held = fillHeld(faces)
  if (!held || !path.length) return path
  const c = steady(held, fps).map((f) => f.x + f.w / 2)
  const edge = (v: number, w: number) => Math.min(1 - w / 2, Math.max(w / 2, v))
  const lo = path.map((b, i) => edge(c[i] - CENTRE_BAND * b.w, b.w))
  const hi = path.map((b, i) => edge(c[i] + CENTRE_BAND * b.w, b.w))
  const x = corridorPath(smooth(c, fps * 0.4), lo, hi, fps * 0.25)
  return path.map((b, i) => ({ ...b, x: Math.min(1 - b.w, Math.max(0, x[i] - b.w / 2)) }))
}

/**
 * The wide view: one crop holding everyone present (their faces with room), at the band's shape.
 * groups: at each frame, the faces of everyone in the shot.
 */
export function groupPath(groups: FBox[][], bandAR: number, sa: number, fps: number, least = 0): FBox[] {
  const unions = groups.map((g) => (g.length ? union(g) : null))
  const held = fillHeld(unions)
  if (!held) return groups.map(() => ({ x: 0, y: 0, w: 1, h: 1 }))
  const known = steady(held, fps).map((f, i) => union([f, held[i]]))
  const hMax = Math.min(1, sa / bandAR)
  const need = known.map((u, i) => {
    const faceH = Math.max(...(groups[i].length ? groups[i] : [u]).map((f) => f.h))
    return Math.min(hMax, Math.max(least, faceH * TIGHT.wide, u.h / (1 - TOP - BELOW - 0.2), ((u.w * (1 + 2 * SIDE)) * sa) / bandAR))
  })
  const h = smooth(rollingMax(need, Math.round(fps * 0.6)), fps * 0.5).map((v, i) => Math.min(hMax, Math.max(need[i], v)))
  const w = h.map((v) => Math.min(1, (v * bandAR) / sa))
  const tx = known.map((u) => u.x + u.w / 2)
  const loX = known.map((u, i) => Math.max(w[i] / 2, u.x + u.w + SIDE * w[i] - w[i] / 2))
  const hiX = known.map((u, i) => Math.min(1 - w[i] / 2, u.x - SIDE * w[i] + w[i] / 2))
  const cx = corridorPath(tx, loX, hiX, fps * 0.8)
  const ty = known.map((u, i) => u.y + u.h / 2 + 0.12 * h[i])
  const loY = known.map((u, i) => Math.max(h[i] / 2, u.y + u.h + BELOW * h[i] - h[i] / 2))
  const hiY = known.map((u, i) => Math.min(1 - h[i] / 2, u.y - TOP * h[i] + h[i] / 2))
  const cy = corridorPath(ty, loY, hiY, fps * 0.8)
  return cx.map((x, i) => clampBox({ x: x - w[i] / 2, y: cy[i] - h[i] / 2, w: w[i], h: h[i] }))
}

/** The shape the wide band needs for a group (width / height in pixels), between 4:3 and the source's own */
export function bandShape(groups: FBox[][], sa: number): number {
  const us = groups.filter((g) => g.length).map(union)
  if (!us.length) return sa
  const widest = Math.max(...us.map((u) => u.w * (1 + 2 * SIDE)))
  const tallest = Math.max(...us.map((u) => u.h / (1 - TOP - BELOW - 0.2)))
  return Math.min(sa, Math.max(4 / 3, (widest * sa) / Math.max(0.01, tallest)))
}

/** A still crop in the middle of the picture (a shot with nobody in it) */
export function centrePath(n: number, slotAR: number, sa: number): FBox[] {
  const h = Math.min(1, sa / slotAR), w = Math.min(1, (h * slotAR) / sa)
  return Array.from({ length: n }, () => ({ x: (1 - w) / 2, y: (1 - h) / 2, w, h }))
}

export function union(bs: FBox[]): FBox {
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y))
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }
}

export function clampBox(b: FBox): FBox {
  const w = Math.min(1, b.w), h = Math.min(1, b.h)
  return { x: Math.min(1 - w, Math.max(0, b.x)), y: Math.min(1 - h, Math.max(0, b.y)), w, h }
}

/** Is `inner` wholly inside `outer` (with a hair of tolerance)? */
export const inside = (inner: FBox, outer: FBox, eps = 1e-6) =>
  inner.x >= outer.x - eps && inner.y >= outer.y - eps && inner.x + inner.w <= outer.x + outer.w + eps && inner.y + inner.h <= outer.y + outer.h + eps

/** How much of `a` lies inside `b` (0–1) */
export function shareInside(a: FBox, b: FBox): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return (ix * iy) / Math.max(1e-9, a.w * a.h)
}

function fillHeld<T>(v: (T | null)[]): T[] | null {
  const first = v.findIndex((x) => x != null)
  if (first < 0) return null
  const out: T[] = []
  let last = v[first]!
  for (const x of v) { if (x != null) last = x; out.push(last) }
  return out
}

function medianOf(v: number[]): number {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}
