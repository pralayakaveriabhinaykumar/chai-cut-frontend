/**
 * What the enhancement panel (components/editor/EnhancePanel.tsx) works out, for any of them: sound, video, colours. No words of any one of
 * them here. A tool measures the clip, says of each step whether it is suggested and why, and keeps what was made as a trail of versions.
 */
export interface EnhanceStep {
  id: string
  name: string
  /** What it does, one line */
  says: string
  suggested: boolean
  /** From the measurement: what was found (suggested), or why it is not needed here. null: nothing to say */
  why: string | null
}
export interface EnhanceStrength { id: string; name: string; says: string }
/** What is asked for, or what a version was made with */
export interface EnhanceChoice { steps: string[]; strength: string }

export const suggestedOf = (steps: EnhanceStep[], strength: string): EnhanceChoice => ({ steps: steps.filter(s => s.suggested).map(s => s.id), strength })

/** What the clip has now, as a choice to change: only that, whatever else its version holds (its times must not be asked for again) */
export const choiceNow = (now: EnhanceChoice | null, strength: string): EnhanceChoice => (now ? { steps: now.steps, strength: now.strength } : { steps: [], strength })

/** The same thing asked for: the order of the steps says nothing */
export const sameChoice = (a: EnhanceChoice | null, b: EnhanceChoice | null): boolean =>
  !!a && !!b && a.strength === b.strength && a.steps.length === b.steps.length && a.steps.every(s => b.steps.includes(s))

// (one sitting: until the page is loaded again. `on`: the tool and the clip)
const agreed = new Set<string>()
export const agree = (on: string, id: string): void => { agreed.add(`${on}:${id}`) }

/** The reason to ask before `id` is switched on, or null: it is suggested for this clip, or was agreed to already */
export function askBeforeStep(on: string, step: EnhanceStep): { why: string | null } | null {
  return step.suggested || agreed.has(`${on}:${step.id}`) ? null : { why: step.why }
}
/** The same for a strength: only above the suggested one (`strengths` go from the least to the most) */
export function askBeforeStrength(on: string, strengths: EnhanceStrength[], suggested: string, id: string): boolean {
  const at = (x: string) => strengths.findIndex(s => s.id === x)
  return at(id) > at(suggested) && !agreed.has(`${on}:strength:${id}`)
}
