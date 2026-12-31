/**
 * PLAN_MORE=on (with the brief): the plan card says first what cannot be done and shows a talking head part by part, and a message may be
 * as long as a script. The worker has a switch of the same name (its lib/planMore.ts); either may go on first: a worker without
 * it reads a long message as it reads any other, and a list is only kept to when this website showed it.
 */
import { proBriefOn } from './proEdit'
import { tidy, tooLong } from '@/app/pro-edit/message'

export const planMoreOn = () => proBriefOn() && (process.env.PLAN_MORE ?? '').trim().toLowerCase() === 'on'

/** The message as it is kept. off: today's way of keeping it */
export function messageOf(s: unknown, off: (s: unknown) => string): string {
  if (!planMoreOn()) return off(s)
  const said = tooLong(String(s ?? ''))
  if (said) throw Object.assign(new Error(said), { status: 400 })
  return tidy(s)
}

export interface Cannot { words: string; why: string; instead: string; tries?: true }
/** What the worker saved with the brief (its lib/planBrief.ts More), as far as it is shown */
export interface SavedMore {
  cannot?: Cannot[]
  list?: { parts: { id: string; lines: { text: string }[]; show: string; what: string; seconds: number; shot?: string; title?: true }[]; out?: { line: { text: string }; why: string }[] } | null
  other?: Record<string, { cannot: Cannot[]; list: boolean }>
}
export interface ShownPart { id: string; says: string; show: 'speaker' | 'broll' | 'graphic' | 'text'; what: string; seconds: number; title: boolean; url: string | null }
export interface ShownMore { cannot: Cannot[]; parts: ShownPart[]; out: { says: string; why: string }[]; /** By "question:choice": what holds once that one is tapped */ other: Record<string, { cannot: Cannot[]; list: boolean }> }

const SHOWS = ['speaker', 'broll', 'graphic', 'text'] as const
const cannots = (v: unknown): Cannot[] => (Array.isArray(v) ? v : []).filter(c => c && typeof c.words === 'string' && typeof c.why === 'string' && typeof c.instead === 'string').map(({ words, why, instead, tries }) => ({ words, why, instead, ...(tries ? { tries } : {}) }))
/** Undefined: switched off, or a brief from before it: the card is the one without it */
export async function shownMore(more: SavedMore | undefined | null, url: (id?: string) => Promise<string | null>): Promise<ShownMore | undefined> {
  if (!planMoreOn() || !more || typeof more !== 'object') return undefined
  const parts = (Array.isArray(more.list?.parts) ? more.list.parts : []).filter(p => p && typeof p.id === 'string' && Array.isArray(p.lines))
  const pictures = new Map(await Promise.all([...new Set(parts.map(p => p.shot))].map(async s => [s, await url(s)] as const)))
  return {
    cannot: cannots(more.cannot),
    parts: parts.map(p => ({ id: p.id, says: p.lines.map(l => l.text).join(' '), show: SHOWS.find(s => s === p.show) ?? 'speaker', what: String(p.what ?? ''), seconds: Number(p.seconds) || 0, title: !!p.title, url: pictures.get(p.shot) ?? null })),
    out: (more.list?.out ?? []).map(o => ({ says: o.line.text, why: o.why })),
    other: Object.fromEntries(Object.entries(more.other ?? {}).map(([k, o]) => [k, { cannot: cannots(o.cannot), list: !!o.list }])),
  }
}
/** What goes to the worker with the answers: that it was shown, and the parts they keep, in their order (all as they were: none) */
export function moreAnswers(more: SavedMore | undefined | null, input: unknown): { more?: true; parts?: string[] } {
  if (!planMoreOn() || !more) return {}
  const ids = (Array.isArray(more.list?.parts) ? more.list.parts : []).map(p => p.id), given = (input as { parts?: unknown } | null)?.parts
  const keep = [...new Set(Array.isArray(given) ? given : [])].filter((x): x is string => ids.includes(x as string))
  return { more: true, ...(keep.length && keep.join() !== ids.join() ? { parts: keep } : {}) }
}
