/**
 * The row of shot cards while it is being changed by hand. A card stands in a place; the places keep their length and their beats, so a
 * card moved takes the length of the place it lands in. The row goes to the worker as it is (its lib/handCards.ts), which has the last word.
 */
export interface Place { window: string; /** Which place of the finished reel; null: a new one */ place: number | null }
/** Why something cannot be done with it, in the worker's words. Not there: it can */
export interface Locks { move?: string; out?: string; swap?: string; bring?: string }
/** written, beats, drop, said: of the place, whatever stands there. label: the shot's own name. only: goes into this place alone. rank: its number in an order that is kept */
export interface Shot { window: string; what: string; fills_ms: number; start_ms?: number; end_ms?: number; beats?: number; drop?: boolean; written?: string; said?: string; label?: string; out?: boolean; only?: number; rank?: number; /** Of something being made: the clip it is done in, and when */ done?: [string, number]; locks?: Locks; url: string | null }
export interface ShotRow { edit_id: string; kind: 'music' | 'making' | 'voice' | 'vlog' | 'dance' | 'steps'; song: string | null; cards: Shot[]; spare: Shot[]; fewest: number; locks?: Locks }

type Find = (window: string) => Shot | undefined
export const rowOf = (cards: Pick<Shot, 'window'>[]): Place[] => cards.map((c, place) => ({ window: c.window, place }))
/** Where a card that is let go at `to` can land: a card that stays where it is keeps its place */
export function landing(row: Place[], from: number, to: number, shot: Find): number {
  for (let i = to; i !== from && row[i]; i += to > from ? -1 : 1) if (!shot(row[i].window)?.locks?.move) return i
  return from
}
/** From one place to another, those between move up: the places themselves stay, and so does every card that may not move */
export function move(row: Place[], from: number, to: number, shot: Find = () => undefined): Place[] {
  if (from === to || !row[from] || !row[to]) return row
  const free = row.flatMap((p, i) => shot(p.window)?.locks?.move ? [] : [i]), windows = free.map(i => row[i].window), [a, b] = [free.indexOf(from), free.indexOf(to)]
  if (a < 0 || b < 0) return row
  windows.splice(b, 0, ...windows.splice(a, 1))
  return row.map((p, i) => free.includes(i) ? { ...p, window: windows[free.indexOf(i)] } : p)
}
export const takeOut = (row: Place[], i: number): Place[] => row.filter((_, k) => k !== i)
export const swap = (row: Place[], i: number, window: string): Place[] => row.map((p, k) => k === i ? { ...p, window } : p)
/** Back into its own place when that is still free, else into a new one after card `after`, or where its number says */
export function bring(row: Place[], window: string, after: number, cards: Pick<Shot, 'window'>[], shot: Find = () => undefined): { row: Place[]; at: number } {
  const own = cards.findIndex(c => c.window === window), free = own >= 0 && !row.some(p => p.place === own), next = row.findIndex(p => p.place !== null && p.place > own), rank = shot(window)?.rank, later = rank === undefined ? -1 : row.findIndex(p => (shot(p.window)?.rank ?? -1) > rank)
  const at = rank !== undefined ? (later < 0 ? row.length : later) : free ? (next < 0 ? row.length : next) : after + 1
  return { at, row: [...row.slice(0, at), { window, place: free ? own : null }, ...row.slice(at)] }
}
export const same = (a: Place[], b: Place[]) => a.length === b.length && a.every((p, i) => p.window === b[i].window && p.place === b[i].place)
/** How long the card in it is seen; null: a new place, its length is found when the reel is made */
export const lengthOf = (p: Place, cards: Shot[]): number | null => p.place === null ? null : cards[p.place].end_ms! - cards[p.place].start_ms!
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const fits = (p: Place, cards: Shot[], s?: Shot) => { const ms = lengthOf(p, cards); return !s || ms === null || s.fills_ms >= ms }
/** The next place in that direction a card can go to. -1: there is none */
export function nextFree(row: Place[], from: number, way: 1 | -1, shot: Find): number { for (let i = from + way; row[i]; i += way) if (!shot(row[i].window)?.locks?.move) return i; return -1 }
/** Something done later standing before what it follows, where the reel had it right */
function undone(row: Place[], cards: Shot[], shot: Find): { at: number; text: string } | null {
  for (const [i, p] of row.entries()) for (const q of row.slice(i + 1)) {
    const a = shot(p.window), b = shot(q.window), [x, y] = [cards.findIndex(c => c.window === p.window), cards.findIndex(c => c.window === q.window)]
    if (a?.done && b?.done && a.done[0] === b.done[0] && a.done[1] > b.done[1] && !(x >= 0 && y >= 0 && x < y)) return { at: i, text: `“${a.what}” is done after “${b.what}”: the order of making it is kept. Put it later, or take one of them out.` }
  }
  return null
}
/** What cannot be, said before anything is sent, and which card it is about. The rest (look-alikes, the song's end, a sentence left bare) only the worker can tell */
export function wrongIn(row: Place[], cards: Shot[], shot: Find, fewest = 3): { text: string; at?: number; short?: boolean } | null {
  if (row.length < fewest) return { text: `A reel needs at least ${fewest} ${cards.some(c => c.rank !== undefined) ? 'steps' : fewest === 1 ? 'shot' : 'shots'}.` }
  const at = row.findIndex(p => !fits(p, cards, shot(p.window))), s = at < 0 ? undefined : shot(row[at].window)
  return s ? { at, short: true, text: `“${s.what}” is too short for place ${at + 1}: it can fill ${seconds(s.fills_ms)} and the place is ${seconds(lengthOf(row[at], cards)!)}.` } : undone(row, cards, shot)
}
/** The least that puts a short shot right: it changes places with the nearest one that is long enough, and fits where that one was. Else a shot
 *  not in the reel stands there */
export function repair(row: Place[], cards: Shot[], shot: Find, spare: Shot[] = []): { row: Place[]; says: string } | null {
  const at = row.findIndex(p => !fits(p, cards, shot(p.window))), me = at < 0 ? undefined : shot(row[at].window)
  if (!me) return null
  const traded = (n: number) => row.map((p, i) => i === at ? { ...p, window: row[n].window } : i === n ? { ...p, window: me.window } : p)
  const near = row.flatMap((p, i) => { const s = shot(p.window); return i !== at && s && !s.locks?.move && s.only === undefined && fits(row[at], cards, s) && fits(p, cards, me) && !undone(traded(i), cards, shot) ? [i] : [] }).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]
  if (near !== undefined) return { row: traded(near), says: `Exchange it with shot ${near + 1}, “${shot(row[near].window)!.what}”` }
  const other = spare.find(s => !s.out && s.only === undefined && !row.some(p => p.window === s.window) && fits(row[at], cards, s) && !undone(swap(row, at, s.window), cards, w => shot(w) ?? (w === s.window ? s : undefined)))
  return other ? { row: swap(row, at, other.window), says: `Put “${other.what}” there instead` } : null
}
