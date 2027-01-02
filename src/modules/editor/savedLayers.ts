// What the editor keeps beside a clip's rows (clips.layers): the same for the website's editor and the phone app's
import type { CaptionPart } from '@/modules/captions/parts'
import type { Groups } from './groups'

/** The caption parts saved beside the rows (clips.layers.captionParts: the export reads them too); none: left out */
export function withCaptionParts<L extends object>(layers: L | null, parts: CaptionPart[]): L | { v: 1; rows: string[]; cut: never[]; parts: string[]; captionParts: CaptionPart[] } | null {
  if (!parts.length) return layers
  return { ...(layers ?? { v: 1 as const, rows: [], cut: [], parts: [] }), captionParts: parts } as L & { captionParts: CaptionPart[] }
}

/** Edited since the last export (clips.layers.editedSinceExport, user 2026-11-12): saved only while true */
export function withExportMark<L extends object>(layers: L | null, edited: boolean): L | { v: 1; rows: string[]; cut: never[]; parts: string[]; editedSinceExport: true } | null {
  if (!edited) return layers
  return { ...(layers ?? { v: 1 as const, rows: [], cut: [], parts: [] }), editedSinceExport: true } as L & { editedSinceExport: true }
}

/**
 * Where the saved rows end (clips.layers.end). An editor's save says it, so the clip is exactly as long as its parts when it
 * is opened again; rows written by anything else since end elsewhere, and it says nothing.
 */
export const withEnd = <L extends object>(layers: L | null, rows: { end_ms: number }[]) =>
  ({ ...(layers ?? { v: 1 as const, rows: [], cut: [], parts: [] }), end: Math.max(0, ...rows.map(r => r.end_ms)) })
export function endSaved(layers: unknown, rows: { end_ms: number }[]): number | null {
  const end = (layers as { end?: unknown } | null)?.end
  return typeof end === 'number' && rows.length && end === Math.max(...rows.map(r => r.end_ms)) ? end : null
}

/** The timeline's groups saved beside the rows (clips.layers.groups: groups.ts); none: left out */
export function withGroupsSaved<L extends object>(layers: L | null, groups: Groups): L | { v: 1; rows: string[]; cut: never[]; parts: string[]; groups: Groups } | null {
  if (!groups.length) return layers
  return { ...(layers ?? { v: 1 as const, rows: [], cut: [], parts: [] }), groups } as L & { groups: Groups }
}

/** The tracks of photos, text and music, saved beside the clip's rows (read back by savedLanes, tracks.ts) */
export function withLanes<L extends object>(layers: L | null, items: Array<{ id: string; track?: number }>, below = 0): L | { v: 1; rows: string[]; cut: never[]; parts: string[]; lanes: Record<string, number>; below?: number } | null {
  const lanes: Record<string, number> = {}
  for (const x of items) if (x.track != null) lanes[x.id] = x.track
  // (`below` is kept with no photo, text or sound on a row too: a clip with only a video under the
  // main video lost it, and the video came back above the main video when opened again, 2026-11-06)
  if (!Object.keys(lanes).length && !(below > 0)) return layers
  // (`below`: how many of the rows sit under the main video on the timeline)
  return { ...(layers ?? { v: 1 as const, rows: [], cut: [], parts: [] }), lanes, ...(below > 0 ? { below } : {}) } as L & { lanes: Record<string, number>; below?: number }
}
