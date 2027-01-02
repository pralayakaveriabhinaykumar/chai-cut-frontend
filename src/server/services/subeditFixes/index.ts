import { subEdit } from '@/server/subedit'
import { shotKey } from '@/server/subedit/shots'
import type { Cast, CheckReport, PlanSection, SubEditOptions } from '@/server/subedit/types'
import { ontoBodies } from './bodies'
import { shotsToShowWhole } from './graphics'
import { withoutNotPeople } from './people'
import { titleShots } from './titles'

// ── Fixes around Raj's planner ──
// Mistakes found on 35 clips of QA (30 Dec 2026), fixed before and after the planner so its one copy stays as it is.
// SUBEDIT_FIXES (this server): a list of people, graphics, bodies. Not set: the plan is the planner's own, but for titles (titles.ts), always shown whole.

export const FIXES = ['people', 'graphics', 'bodies'] as const
export type Fix = (typeof FIXES)[number]

export function fixesOn(value: string | undefined = process.env.SUBEDIT_FIXES): Set<Fix> {
  const asked = (value ?? '').split(',').map(v => v.trim())
  return new Set(FIXES.filter(f => asked.includes(f)))
}

/** The choices the planner is given (the page's shots are found with the same) */
export const fixedOptions = (cast: Cast, opts: SubEditOptions, on: Set<Fix>): SubEditOptions => (on.has('people') ? withoutNotPeople(cast, opts) : opts)

/** The planner's plan with the fixes that are on */
export function planFixed(cast: Cast, given: SubEditOptions, canvasAR: number, on: Set<Fix> = fixesOn()): { sections: PlanSection[]; report: CheckReport } {
  const opts = fixedOptions(cast, given, on)
  let { sections, report } = subEdit(cast, opts, canvasAR)
  if (opts.only == null) {
    const asked = [...titleShots(cast, opts, canvasAR), ...(on.has('graphics') ? shotsToShowWhole(cast, sections) : [])]
    const shown = new Set(sections.filter(s => s.whole).map(s => shotKey(s.startMs)))
    const whole = [...new Set(asked)].filter(k => opts.shots?.[k] === undefined && !shown.has(k))
    if (whole.length) {
      ({ sections, report } = subEdit(cast, { ...opts, shots: { ...opts.shots, ...Object.fromEntries(whole.map(k => [k, 'wide' as const])) } }, canvasAR))
      // (ours, not the person's own choice: the panel must not say they chose it)
      const ours = new Set(whole)
      sections = sections.map(s => {
        if (!s.chosen || !ours.has(String(Math.round(s.startMs)))) return s
        const { chosen: _, ...rest } = s
        return { ...rest, whole: 'title' as const }
      })
    }
  }
  if (on.has('bodies')) sections = ontoBodies(cast, sections)
  return { sections, report }
}
