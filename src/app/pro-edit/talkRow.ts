/**
 * The lines and shots of a finished talking head edit while they are being changed by hand. Every line there is keeps its place in the
 * list, those that are out too, so one brought back is where it was. The whole list goes to the worker (its lib/talkCards.ts), which
 * reads it against the record of the edit and has the last word.
 */
export interface TalkShot { id: string; kind: 'graphic' | 'broll'; what: string; ms: number; on: boolean; /** Off because its line is out: it comes back with the line */ gone?: boolean; url: string | null }
export interface TalkLine { id: string; /** ••• where something private is hidden */ words: { t: string; ms: number }[]; cut: [number, number]; in: boolean; /** Left out for a length */ short?: boolean; /** Begins as if it goes on from the line before it */ leans?: boolean; shots: TalkShot[]; url: string | null }
export interface TalkRow { edit_id: string; kind: 'talk'; length_ms: number; lines: TalkLine[]; loose: TalkShot[] }
/** As it should be */
export interface TalkPlan { lines: { id: string; in: boolean; cut: [number, number] }[]; /** Only the shots that are to be another way */ shots: { id: string; on: boolean }[] }
type Row = Pick<TalkRow, 'lines' | 'loose'>

/** A line keeps at least this many words: shorter, it is taken out whole */
export const LEAST_WORDS = 2
export const planOf = (r: Row): TalkPlan => ({ lines: r.lines.map(l => ({ id: l.id, in: l.in, cut: l.cut })), shots: [] })
export const inPlan = (p: TalkPlan): string[] => p.lines.filter(l => l.in).map(l => l.id)
export const samePlan = (a: TalkPlan, b: TalkPlan): boolean => inPlan(a).join() === inPlan(b).join() && a.lines.every(l => { const o = b.lines.find(x => x.id === l.id); return !!o && (!l.in || o.cut[0] === l.cut[0] && o.cut[1] === l.cut[1]) }) && a.shots.length === b.shots.length && a.shots.every(s => b.shots.some(o => o.id === s.id && o.on === s.on))
const shotsOf = (l: TalkLine | undefined) => l?.shots ?? []
/** A line that goes takes the wishes about its shots with it */
export function setIn(p: TalkPlan, r: Row, id: string, on: boolean): TalkPlan {
  const mine = new Set(shotsOf(r.lines.find(l => l.id === id)).map(s => s.id))
  return { lines: p.lines.map(l => l.id === id ? { ...l, in: on } : l), shots: on ? p.shots : p.shots.filter(s => !mine.has(s.id)) }
}
/** To another place among the lines that are in; those that are out stay behind the line they follow */
export function moveLine(p: TalkPlan, id: string, to: number): TalkPlan {
  const on = inPlan(p), from = on.indexOf(id)
  if (from < 0 || to === from || !on[to]) return p
  const me = p.lines.find(l => l.id === id)!, rest = p.lines.filter(l => l !== me), k = rest.findIndex(l => l.id === on[to]) + (to > from ? 1 : 0)
  return { ...p, lines: [...rest.slice(0, k), me, ...rest.slice(k)] }
}
/** One word off its start or end (1), or back on (-1). The same plan when it cannot be */
export function trim(p: TalkPlan, r: Row, id: string, end: 0 | 1, by: 1 | -1): TalkPlan {
  const l = p.lines.find(l => l.id === id), n = r.lines.find(l => l.id === id)?.words.length ?? 0
  if (!l) return p
  const cut: [number, number] = [l.cut[0], l.cut[1]]; cut[end] += by
  return cut[end] < 0 || by > 0 && n - cut[0] - cut[1] < LEAST_WORDS ? p : { ...p, lines: p.lines.map(x => x === l ? { ...x, cut } : x) }
}
export const shotOn = (p: TalkPlan, s: TalkShot): boolean => p.shots.find(x => x.id === s.id)?.on ?? s.on
export const setShot = (p: TalkPlan, s: TalkShot, on: boolean): TalkPlan => ({ ...p, shots: [...p.shots.filter(x => x.id !== s.id), ...(on === s.on ? [] : [{ id: s.id, on }])] })
export const wordsIn = (l: TalkLine, cut: [number, number]) => l.words.slice(cut[0], l.words.length - cut[1])
export const lineMs = (l: TalkLine, cut: [number, number]) => wordsIn(l, cut).reduce((n, w) => n + w.ms, 0)
/** About how long the video is then: its end card and the like stay as long as they are */
export function lengthOf(r: Pick<TalkRow, 'lines' | 'length_ms'>, p: TalkPlan): number {
  const sum = (v: TalkPlan['lines']) => v.reduce((n, x) => { const l = r.lines.find(l => l.id === x.id); return l && x.in ? n + lineMs(l, x.cut) : n }, 0)
  return Math.max(0, r.length_ms + sum(p.lines) - sum(r.lines))
}
/** Lines that may make no sense now: they begin with “so”, “but” … and another line stands before them than in the video. Said, never refused */
export function oddLines(r: Row, p: TalkPlan): string[] {
  const was = r.lines.filter(l => l.in).map(l => l.id), now = inPlan(p), all = r.lines.map(l => l.id)
  return now.filter((id, i) => {
    const l = r.lines.find(l => l.id === id)!, before = was.includes(id) ? was[was.indexOf(id) - 1] : all[all.indexOf(id) - 1]
    return !!l.leans && !p.lines.find(x => x.id === id)!.cut[0] && now[i - 1] !== before
  })
}

// ── What was sent, checked on the server ─────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const OLD = 'These cards could not be read. Load the page again.'
/** Only the lines and shots of this very video, each once. A string: why not */
export function readPlan(raw: unknown, r: Row): TalkPlan | string {
  const o = obj(raw), lines = Array.isArray(o.lines) ? o.lines.slice(0, 2001).map(obj) : [], shots = Array.isArray(o.shots) ? o.shots.slice(0, 401).map(obj) : [], out: TalkPlan = { lines: [], shots: [] }
  if (lines.length !== r.lines.length || new Set(lines.map(l => l.id)).size !== lines.length || shots.length > 400) return OLD
  for (const l of lines) {
    const was = r.lines.find(x => x.id === l.id), cut = l.cut
    if (!was || typeof l.in !== 'boolean' || !Array.isArray(cut) || cut.length !== 2 || cut.some(n => !Number.isInteger(n) || n < 0)) return OLD
    if (l.in && cut[0] + cut[1] > 0 && was.words.length - cut[0] - cut[1] < LEAST_WORDS) return `A line needs at least ${LEAST_WORDS} words. Take the whole line out if you do not want it.`
    out.lines.push({ id: was.id, in: l.in, cut: l.in ? [cut[0], cut[1]] : was.cut })
  }
  if (!out.lines.some(l => l.in)) return 'One line has to stay in the video.'
  for (const s of shots) {
    const line = r.lines.find(l => l.shots.some(x => x.id === s.id)), was = [...(line?.shots ?? []), ...r.loose].find(x => x.id === s.id)
    if (!was || typeof s.on !== 'boolean' || out.shots.some(x => x.id === was.id)) return OLD
    if (s.on && !was.on && (was.gone || line && !out.lines.find(l => l.id === line.id)!.in)) return `This ${was.kind === 'graphic' ? 'graphic' : 'B-roll shot'} belongs to a line that is not in the video. Bring the line back first.`
    if (s.on !== was.on && out.lines.find(l => l.id === line?.id)?.in !== false) out.shots.push({ id: was.id, on: s.on })
  }
  return out
}
/** What is another, in a few words: "1 line out, another order" */
export function saysPlan(r: Row, p: TalkPlan): string {
  const was = planOf(r), had = inPlan(was), now = inPlan(p), n = (k: number, one: string, what: string) => k ? `${k} ${one}${k === 1 ? '' : 's'} ${what}` : '', all = [...r.lines.flatMap(l => l.shots), ...r.loose]
  const shots = (kind: TalkShot['kind'], on: boolean) => p.shots.filter(s => s.on === on && all.find(x => x.id === s.id)?.kind === kind).length, stay = now.filter(id => had.includes(id)), back = now.filter(id => !had.includes(id))
  const cut = p.lines.filter(l => { const o = was.lines.find(x => x.id === l.id)!; return l.in && (o.cut[0] !== l.cut[0] || o.cut[1] !== l.cut[1]) }), size = (l: TalkPlan['lines'][number]) => l.cut[0] + l.cut[1], less = cut.filter(l => size(l) > size(was.lines.find(x => x.id === l.id)!)).length
  const order = p.lines.map(l => l.id).filter(id => now.includes(id)).join() !== r.lines.map(l => l.id).filter(id => now.includes(id)).join() && (stay.length > 1 || back.length > 0)
  return [n(had.filter(id => !now.includes(id)).length, 'line', 'out'), n(back.length, 'line', 'back'), order ? 'another order' : '', n(less, 'line', 'shorter'), n(cut.length - less, 'line', 'with other words'),
    n(shots('graphic', false), 'graphic', 'out'), n(shots('graphic', true), 'graphic', 'back'), n(shots('broll', false), 'B-roll shot', 'out'), n(shots('broll', true), 'B-roll shot', 'back')].filter(Boolean).join(', ')
}
