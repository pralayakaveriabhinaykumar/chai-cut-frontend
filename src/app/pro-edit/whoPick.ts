/** Who is tapped under "Who should I focus on?": places in the row of faces. `none` is the place of "No particular focus" */
export function tapped(on: readonly number[], i: number, none: number): number[] {
  if (i === none) return [none]
  const faces = on.filter(x => x !== none)
  return faces.includes(i) ? faces.filter(x => x !== i) : [...faces, i].sort((a, b) => a - b)
}
/** Everybody tapped is still a choice (they are all to be seen), and not the same as nobody in particular */
export const countOf = (on: readonly number[], none: number) => { const n = on.filter(x => x !== none).length; return n > 1 ? `${n} people` : n ? '1 person' : '' }
/** One as it always went to the worker, several as a list */
export const answerOf = (on: readonly number[]): number | number[] => on.length === 1 ? on[0] : [...on]
interface Card { id: string; guess: number; must?: true; needs?: string; choices: { person?: string }[] }
/** Is this question on the card now? One that hangs on the people ("How much should it focus on them?") only while somebody is chosen */
export function asksNow(q: Card, all: Card[], choices: Record<string, number | number[]>): boolean {
  const who = q.needs ? all.find(x => x.id === q.needs) : undefined
  return !who || [choices[who.id] ?? (who.must ? [] : who.guess)].flat().some(i => !!who.choices[i]?.person)
}
/** The answer to a question about a finished reel, as they would type it: "2", "1 and 3", "1, 3 and 4" */
export const typedOf = (on: readonly number[], none: number) => on.includes(none) ? 'No particular focus' : on.map(i => String(i + 1)).join(', ').replace(/, (\d+)$/, ' and $1')
