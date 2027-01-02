/**
 * "Who should I focus on?" on the plan card: one face or several. One is a number, as every answer; several are a list of numbers
 * (the worker reads both). Everyone tapped is not the same as "No particular focus".
 */
interface Asked { id: string; picked?: string[]; choices: { say: string; person?: string }[] }
export type Tapped = number | number[]

/** What was tapped, as it goes to the worker; undefined: nothing that was shown */
export function whoAnswer(q: Asked, v: unknown): Tapped | undefined {
  if (q.id !== 'main' || !Array.isArray(v)) return typeof v === 'number' && q.choices[v] ? v : undefined
  const there = q.choices.flatMap((_, i) => v.includes(i) ? [i] : []), faces = there.filter(i => q.choices[i].person), on = faces.length ? faces : there
  return on.length > 1 ? on : on[0]
}
/** Tapped on the plan before this one, and they have not touched it since: answered */
export const stillPicked = (q: Asked) => q.id === 'main' && Array.isArray(q.picked)
/** What stands in the chat once they have answered */
export function answeredSays(q: Asked, v: Tapped | undefined): string[] {
  const on = v !== undefined ? [v].flat() : stillPicked(q) ? q.choices.flatMap((c, i) => q.picked!.length ? (c.person && q.picked!.includes(c.person) ? [i] : []) : c.person ? [] : [i]) : []
  const says = on.flatMap(i => q.choices[i]?.say ?? [])
  // (“Yes, use it” says nothing without its question)
  if (q.id === 'ref_song' && on.length) return [on[0] === 0 ? 'The song from your reference reel' : 'Another song, not the one in your reference reel']
  if (q.id === 'ref_which' && on.length) return [on[0] === q.choices.length - 1 ? 'No clip of yours is the reel to copy' : `Copy the style of ${says[0]}`]
  if (q.id === 'crew' && on.length) return [on[0] === 0 ? 'Keep the camera crew out' : 'Use the shots with the camera crew too']
  return says.length > 1 ? [says.join(', ').replace(/, ([^,]*)$/, ' and $1')] : says
}
