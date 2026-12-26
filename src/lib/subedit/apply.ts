// Copy of mobileR src/editor/subedit/apply.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import type { ClipDoc, Keyframe, Part, PartView, Reframe } from './phoneDoc'
import type { Cast, FBox, PlanSection } from './types'

/**
 * The plan as the clip's reframe layer: each section with its boxes and crops keyed in source ms.
 * The clip's parts are left as they are.
 */
export function toReframe(sections: PlanSection[], cast: Cast): Reframe {
  return {
    sections: sections.map((s) => {
      const times = cast.frames.slice(s.from, s.to + 1).map((f) => f.t)
      const view: PartView = {
        layout: s.layout,
        fill: s.layout === 'wide' ? 'blur' : 'black',
        slots: s.slots.map((slot) => ({
          rect: slot.rect,
          person: slot.person,
          keys: simplify(slot.path.map((b, k) => ({ tMs: Math.round(times[k]), x: r5(b.x), y: r5(b.y), w: r5(b.w), h: r5(b.h) })), 0.0015),
        })),
      }
      return { srcStartMs: Math.round(s.startMs), srcEndMs: Math.round(s.endMs), view }
    }),
  }
}

const r5 = (v: number) => Math.round(v * 100000) / 100000

/**
 * Fewer keyframes, same motion: drops points the straight line between their neighbours already
 * passes within `tol` of (Ramer–Douglas–Peucker on position and size). The engine eases linearly
 * between keys, so the result moves within `tol` of the planned path.
 */
export function simplify(keys: Keyframe[], tol: number): Keyframe[] {
  if (keys.length <= 2) return keys
  const keep = new Array(keys.length).fill(false)
  keep[0] = keep[keys.length - 1] = true
  const stack: [number, number][] = [[0, keys.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let worst = -1, dmax = 0
    for (let i = a + 1; i < b; i++) {
      const f = (keys[i].tMs - keys[a].tMs) / Math.max(1, keys[b].tMs - keys[a].tMs)
      const lerp = (k: keyof FBox) => keys[a][k] + (keys[b][k] - keys[a][k]) * f
      const d = Math.max(Math.abs(keys[i].x - lerp('x')), Math.abs(keys[i].y - lerp('y')), Math.abs(keys[i].w - lerp('w')), Math.abs(keys[i].h - lerp('h')))
      if (d > dmax) { dmax = d; worst = i }
    }
    if (dmax > tol && worst > 0) { keep[worst] = true; stack.push([a, worst], [worst, b]) }
  }
  return keys.filter((_, i) => keep[i])
}

/**
 * Joins back the pieces the first Sub-edit cut parts into (it put a layout on each part; now the
 * layouts live on the reframe layer): no views, and neighbours joined where nothing else differs
 * (same settings, one after the other in the video, no transition between). True if anything changed.
 */
export function clearViews(doc: ClipDoc): boolean {
  if (!doc.parts.some((p) => p.view)) return false
  const out: Part[] = []
  for (const p of doc.parts) {
    const had = !!p.view
    const q: Part = { ...p, view: null }
    const prev = out[out.length - 1]
    if (had && prev && prev.view === null && joinable(prev, q) && !doc.transitions[prev.id]) {
      prev.srcEndMs = q.srcEndMs
      if (doc.transitions[q.id]) { doc.transitions[prev.id] = doc.transitions[q.id]; delete doc.transitions[q.id] }
    } else out.push(q)
  }
  doc.parts = out
  return true
}

function joinable(a: Part, b: Part): boolean {
  return Math.abs(a.srcEndMs - b.srcStartMs) < 1 && b.freezeMs === 0 && a.speed === b.speed && a.keepPitch === b.keepPitch && a.volume === b.volume && a.muted === b.muted && a.rotate === b.rotate && a.flip === b.flip && !a.crop && !b.crop && !a.keyframes.length && !b.keyframes.length
}
