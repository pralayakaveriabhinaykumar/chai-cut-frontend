import type { ReadyPlace } from '@/server/dev/readyTemplates'

/** Where a place is in the template's preview: the moment to show (seconds) and its box (% of the frame: left, top, width, height) */
export type Spot = { at: number; box: [number, number, number, number] | null }

// The picture cards of "Content creation" stand still together at 5.58 s; measured there on the preview (480 x 854)
const card = (x: number, y: number): Spot => ({ at: 5.58, box: [x / 9.6, (80 + y / 2) / 8.54, 24.6, 13.8] })
const brush = (at: number): Spot => ({ at, box: [47, 13, 53, 35] })
const MEASURED: Record<string, Record<string, Spot>> = {
  'content-creation': { 'picture-1': card(78, 355), 'picture-2': card(145, 547), 'picture-3': card(331, 648), 'picture-4': card(527, 581), 'picture-5': card(623, 394), 'picture-6': card(557, 195), 'picture-7': card(370, 102), 'picture-8': card(172, 168) },
  'red-story': { 'picture-1': brush(1.63), 'picture-2': brush(2.51), 'picture-3': brush(3.33) },
}

/** A clip fills the frame; a picture nobody measured shows its moment with no box */
export function spotOf(template: string, p: ReadyPlace): Spot {
  const from = p.from_frame ?? 0, at = (from + ((p.to_frame ?? from) - from) * 0.55) / 30
  return MEASURED[template]?.[p.id] ?? { at: p.kind === 'logo' ? 1 : at, box: p.box ?? (p.kind === 'clip' ? [0, 0, 100, 100] : null) }
}
