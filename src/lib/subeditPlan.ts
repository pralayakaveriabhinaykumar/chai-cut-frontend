// ── Sub-edit: what the server's plan sends the editor (types only) ──
// The planner runs on our server only (owner's rule, 27 Dec 2026): the editor sends the person's choices to
// /api/clips/[clipId]/subedit/plan and gets the finished parts back (src/server/services/subeditPlan.ts makes them).
// Nothing here plans; the browser keeps only what lays a finished plan into the clip (modules/editor/subedit.ts).

import type { LayoutType } from '@chai-cut/shared'
import type { AutoReason, CastPerson, CheckReport, SubEditOptions } from '@/server/subedit/types'
import type { ShotHere } from '@/server/subedit/shots'

export type { AutoReason, CastPerson, CheckReport, ShotHere, SubEditOptions }

/** What a part is to Sub-edit (saved beside it: segments.subedit — backend subedit_clip.ts SubEditMark) */
export interface SubEditMark {
  people: number[]
  around: number[]
  /** Who each slot follows, top to bottom (null: the whole group, or nobody) */
  slots: (number | null)[]
  talker?: number | null
  cutaway?: { who: number | null; auto?: AutoReason }
  film?: boolean
  whole?: 'title' | 'spread'
  chosen?: boolean
  srcStartMs: number
}

/** A view's crop at a moment of the part (clip ms; fractions of the source) */
export interface PlanKey { t_ms: number; x: number; y: number; w: number; h: number }

/** One planned part, in source clip time (0 = the clip's start in the video): its layout and each slot's views, top to bottom */
export interface PlanPart { start_ms: number; end_ms: number; layout: LayoutType; slotKfs: PlanKey[][]; subedit: SubEditMark }

/** The server's plan of a clip for one set of choices */
export interface PlanResult {
  parts: PlanPart[]
  /** The planner's own check (the panel's check line, the automatic cutaways) */
  report: CheckReport
  /** Every camera shot of the clip and who is seen in it, with these choices (the panel's "this shot") */
  shots: ShotHere[]
}

/** What the editor gets of a clip's reading: never the reading itself, only who is in it and the stretch it covers */
export interface ReadingSummary {
  /** The video's ms the reading covers */
  startMs: number
  endMs: number
  people: CastPerson[]
}
