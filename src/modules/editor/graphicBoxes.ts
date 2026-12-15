/**
 * Where each pro edit graphic really is on the frame (0–1: x, y, w, h), measured by the graphics renderer
 * (GraphicMeasurer when the editor opens, GraphicFrame while one is shown live). Its overlay's box covers the whole
 * frame, so without this a click anywhere picked whichever graphic lay on top — the designed words over the card the
 * creator pointed at (QA, 14 Dec 2026). Kept in memory only: no save, no undo step; measured again on each visit.
 * Keyed by the overlay and its scene (a changed word can change the box).
 */
import { create } from 'zustand'
import type { GraphicScene } from '@chai-cut/shared'

export type Box = [number, number, number, number]

/** Where a graphic shows: midway, and every 200 ms of its time ([t ms, box | null]) — a designed-words scene puts each
 *  phrase in its own place, one after another */
export interface Placed { box: Box | null; timeline: [number, Box | null][] }

interface State { boxes: Record<string, Placed | null>; set: (key: string, placed: Placed | null) => void }
export const useGraphicBoxes = create<State>(set => ({
  boxes: {},
  set: (key, placed) => set(s => (s.boxes[key] === placed ? s : { boxes: { ...s.boxes, [key]: placed } })),
}))

/** Where it shows at `t` ms into its own time: the measure at or just before t (its midway box when not measured over time) */
export function boxAt(p: Placed | null | undefined, t: number): Box | null {
  if (!p) return null
  if (!p.timeline.length) return p.box
  let best: Box | null = null
  for (const [at, b] of p.timeline) { if (at <= t + 1) best = b; else break }
  return best
}

/** A measure from the renderer as kept here */
export function placedOf(box: unknown, timeline: unknown): Placed {
  const tl = Array.isArray(timeline) ? timeline.filter(x => Array.isArray(x) && typeof x[0] === 'number').map(x => [x[0] as number, usableBox(x[1])] as [number, Box | null]) : []
  return { box: usableBox(box), timeline: tl.sort((a, b) => a[0] - b[0]) }
}

const sceneKeys = new WeakMap<object, string>()
/** The key a graphic's box is kept under: its overlay and its scene as it is now */
export function boxKey(overlayId: string, spec: GraphicScene): string {
  let k = sceneKeys.get(spec)
  if (!k) {
    const s = JSON.stringify({ t: spec.template, d: spec.data, l: spec.look, w: spec.width, h: spec.height })
    let h = 0
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
    k = `${s.length}:${h}`
    sceneKeys.set(spec, k)
  }
  return `${overlayId}:${k}`
}

/** A usable box (not empty, inside the frame give or take) or null */
export function usableBox(b: unknown): Box | null {
  return Array.isArray(b) && b.length === 4 && b.every(n => typeof n === 'number' && isFinite(n)) && b[2] > 0.02 && b[3] > 0.02 ? b as Box : null
}

/**
 * The piece of a graphic picked to change on its own (a card's box, its big value, its label…), and the pieces the
 * live renderer reported for the picked graphic (scenes.html pieceMap) — the preview's PieceLayer and the Graphic
 * panel's piece settings read them. In memory only.
 */
interface PieceState {
  owner: string | null
  pieces: import('@/lib/shared/graphics').GraphicPiece[]
  picked: string | null
  /** The piece being typed in on the preview (its words editable in place) */
  typing: string | null
  /** Where the graphic was clicked to pick it (0–1 of its box): the piece there is picked once its pieces are known */
  aim: { owner: string; x: number; y: number } | null
  setPieces: (owner: string, pieces: import('@/lib/shared/graphics').GraphicPiece[]) => void
  pick: (owner: string | null, path: string | null) => void
  setTyping: (owner: string, path: string | null) => void
  aimAt: (owner: string, x: number, y: number) => void
  clearAim: () => void
}
/** The piece under a point (0–1 of the frame): the smallest there, a word before the card round it */
export function pieceUnder(pieces: import('@/lib/shared/graphics').GraphicPiece[], x: number, y: number) {
  const pad = 0.006
  const under = pieces.filter(p => x >= p.rect[0] - pad && x <= p.rect[0] + p.rect[2] + pad && y >= p.rect[1] - pad && y <= p.rect[1] + p.rect[3] + pad)
  under.sort((a, b) => a.rect[2] * a.rect[3] - b.rect[2] * b.rect[3])
  return under[0] ?? null
}
export const useGraphicPieces = create<PieceState>(set => ({
  owner: null, pieces: [], picked: null, typing: null, aim: null,
  setPieces: (owner, pieces) => set(s => {
    const base = s.owner === owner ? (pieces.length === 0 && s.pieces.length === 0 ? null : { pieces }) : { owner, pieces, picked: null, typing: null }
    // (a click that picked the graphic: the piece under it is picked as soon as the pieces come)
    if (s.aim?.owner === owner && pieces.length) {
      const hit = pieceUnder(pieces, s.aim.x, s.aim.y)
      return { ...(base ?? {}), owner, aim: null, ...(hit ? { picked: hit.path } : {}) }
    }
    return base ?? s
  }),
  pick: (owner, path) => set(s => ({ owner, picked: path, typing: null, aim: null, pieces: s.owner === owner ? s.pieces : [] })),
  setTyping: (owner, path) => set(s => (s.owner === owner ? { typing: path } : s)),
  aimAt: (owner, x, y) => set({ aim: { owner, x, y } }),
  clearAim: () => set(s => (s.aim ? { aim: null } : s)),
}))

/** The one empty piece list (a selector must hand back the same value when nothing changed: a new [] each time made
 *  React redraw for ever — "maximum update depth", QA 14 Dec 2026) */
export const NO_PIECES: import('@/lib/shared/graphics').GraphicPiece[] = []
