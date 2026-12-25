import sql from '@/lib/db'
import { DESIGN_BASE, type ThumbChoice } from '@/modules/thumbnail/types'

/**
 * What happens to each cover (thumbnail maker phase 5): picked, edited, downloaded here; made by the worker, which made the
 * table (cover_events). No user is kept: only the clip, the cover's place in the set, its layout, palette and the clip's
 * kind. The counts lean the mix of layouts the worker makes (lib/coverRules.ts layoutWeights) and feed the admin's view.
 * Logging never gets in the way: nothing here throws or is awaited on the user's path, and a database without the table
 * yet just logs nothing
 */
export type CoverEvent = 'picked' | 'edited' | 'downloaded'

/** What a saved choice says the user did, against the one before it: a cover picked (another one than before), and a
 *  cover changed for the first time (its own changes appear) */
export function choiceEvents(was: Pick<ThumbChoice, 'style' | 'custom'> | null | undefined, now: Pick<ThumbChoice, 'style' | 'custom'>): Array<{ style: number; event: CoverEvent }> {
  const out: Array<{ style: number; event: CoverEvent }> = []
  if (now.style != null && now.style !== (was?.style ?? null)) out.push({ style: now.style, event: 'picked' })
  for (const k of Object.keys(now.custom ?? {})) {
    const style = Number(k)
    if (Number.isInteger(style) && !(was?.custom && k in was.custom)) out.push({ style, event: 'edited' })
  }
  return out
}

/** A style the browser sent (a painted cover's: DESIGN_BASE + its place), else null */
export const cleanStyle = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= DESIGN_BASE && v < DESIGN_BASE + 100 ? v : null)

export function logCoverEvents(clipId: string, events: Array<{ style: number; event: CoverEvent }>) {
  const ok = events.filter(e => cleanStyle(e.style) != null)
  if (!ok.length) return
  void sql`
    INSERT INTO cover_events (clip_id, design, layout, palette, kind, name, event)
    SELECT t.clip_id, x.i, t.plan->'designs'->x.i->'paint'->>'layout', t.plan->'designs'->x.i->'paint'->>'palette', t.plan->>'kind',
      t.plan->'designs'->x.i->>'name', x.event
    FROM clip_thumbnails t, unnest(${ok.map(e => e.style - DESIGN_BASE)}::int[], ${ok.map(e => e.event)}::text[]) AS x(i, event)
    WHERE t.clip_id = ${clipId} AND t.plan->'designs'->x.i ? 'paint'
  `.catch(e => console.warn('[cover-events] not logged:', e instanceof Error ? e.message : e))
}
