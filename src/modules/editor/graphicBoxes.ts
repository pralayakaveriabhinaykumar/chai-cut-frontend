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

interface State { boxes: Record<string, Box | null>; set: (key: string, box: Box | null) => void }
export const useGraphicBoxes = create<State>(set => ({
  boxes: {},
  set: (key, box) => set(s => (s.boxes[key] === box ? s : { boxes: { ...s.boxes, [key]: box } })),
}))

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
