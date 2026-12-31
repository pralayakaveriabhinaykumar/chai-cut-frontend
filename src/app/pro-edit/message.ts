// A message to Pro edit, tidied and measured the same way by the box and by the server (PLAN_MORE=on): line breaks and lists stay,
// and one that is too long is refused with a sentence, never cut.
export const MOST = 6000
/** From here on the count is shown under the box */
export const NEAR = 5000

/** Line breaks as one kind, no spaces at a line's end, one empty line at the most; and nothing a database cannot hold */
export const tidy = (s: unknown) => String(s ?? '').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\p{Cs}]/gu, '').replace(/[^\P{Cc}\n\t]/gu, '').replace(/[^\S\n]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
/** Characters as a person counts them: an emoji of one code is one */
export const lengthOf = (s: string) => [...tidy(s)].length
export const count = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',')
/** Null: it fits */
export function tooLong(s: string, most = MOST): string | null {
  const n = lengthOf(s)
  return n > most ? `Your message is ${count(n)} characters long and I can read up to ${count(most)}. Make it ${count(n - most)} shorter and send again. Nothing was sent, and your text is still here.` : null
}
/** The chat's name in the list: its first line that says something */
export function titleOf(s: string, most = 80): string {
  const line = s.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).find(l => /[\p{L}\p{N}]/u.test(l)) ?? s.replace(/\s+/g, ' ').trim()
  return [...line].slice(0, most).join('')
}
/** A phone number as people write one, on one line; the times of a shot list and dates are none (the worker's lib/planMore.ts phoneIn: keep them in step) */
export function phoneIn(text: string): string | undefined {
  for (const line of text.split('\n')) for (const m of line.match(/\+?\d[\d \t-]{6,18}\d/g) ?? []) {
    const n = m.replace(/\D/g, ''), groups = m.split(/[^\d]+/).filter(Boolean)
    if (n.length < 8 || n.length > 13 || /\b(?:19|20)\d\d\s*-\s*\d{1,2}\s*-\s*\d{1,2}\b/.test(m)) continue
    if (m.trim().startsWith('+') || (/^(?:91|0)?[6-9]\d{9}$/.test(n) && groups.some(g => g.length >= 3)) || groups.some(g => g.length >= 4)) return m.trim()
  }
}
