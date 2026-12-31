/**
 * "What should I highlight?" on the plan card (the worker's SHOT_ASK=on: its lib/highlightAsk.ts writes the question): several of its
 * pictures may be tapped, or "You choose". No switch here: a worker without it asks no such question.
 */
interface Choice { say: string; shot?: string; pic?: string }
interface Asked { questions?: { id: string; picked?: string[]; choices: Choice[] }[] }
const MOST = 6
const questionOf = (b: Asked | null | undefined) => b?.questions?.find(q => q.id === 'highlight')

/** What goes to the worker with the answers: shots that were shown. [] is "You choose"; nothing sent: not touched */
export function highlightAnswer(b: Asked | null | undefined, input: unknown): { highlight?: string[] } {
  const q = questionOf(b), given = (input as { highlight?: unknown } | null)?.highlight
  if (!q || !Array.isArray(given)) return {}
  const shown = q.choices.flatMap(c => c.shot ?? []), keep = shown.filter(s => given.includes(s)).slice(0, MOST)
  // (only shots nobody showed: as if nothing was sent, never "You choose")
  return given.length && !keep.length ? {} : { highlight: keep }
}
/** What stands in the chat once they have answered */
export const highlightSays = (b: Asked | null | undefined, a: { highlight?: string[] } | null | undefined): string[] => {
  const q = questionOf(b), ids = a?.highlight ?? q?.picked ?? []
  return q ? q.choices.filter(c => c.shot && ids.includes(c.shot)).map(c => c.say) : []
}
