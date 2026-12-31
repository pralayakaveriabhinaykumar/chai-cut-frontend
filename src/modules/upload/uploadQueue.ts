// Up to 60 clips uploaded one after another in the Pro edit chat (CLIPS_60): what is next, what failed and is tried again, how far all
// of it is, and where each one belongs. No browser in here: useUploadQueue.ts drives the uploader with it.

export interface QueueItem<F = File> { /** Its place among all that were picked: the order they are sent in */ n: number; file: F; state: 'waiting' | 'up' | 'failed'; /** Goes of the uploader at it */ tries: number; /** Put back once by itself after the others */ again: boolean; why?: string; canRetry?: boolean }
export interface Queue<F = File> { items: QueueItem<F>[]; /** Picked so far: the next one's place */ picked: number; doneBytes: number; done: number }
export const EMPTY: Queue<never> = { items: [], picked: 0, doneBytes: 0, done: 0 }
/** A dropped upload goes on where it stopped so many times, before the next clip has its turn */
export const TRIES = 2

type Sized = { size: number; name: string }
const change = <F>(q: Queue<F>, n: number, to: Partial<QueueItem<F>>): Queue<F> => ({ ...q, items: q.items.map(i => i.n === n ? { ...i, ...to } : i) })
/** (a round that is over begins to count anew) */
export const add = <F>(q: Queue<F>, files: F[]): Queue<F> => ({ ...(q.items.length ? q : { ...q, done: 0, doneBytes: 0 }), picked: q.picked + files.length, items: [...q.items, ...files.map((file, i): QueueItem<F> => ({ n: q.picked + i, file, state: 'waiting', tries: 0, again: false }))] })
export const current = <F>(q: Queue<F>) => q.items.find(i => i.state === 'up') ?? null
/** What goes up next: the first that waits; when none does, each that failed for the connection gets one more turn */
export function next<F>(q: Queue<F>): { q: Queue<F>; item: QueueItem<F> | null } {
  const item = current(q) ? null : q.items.find(i => i.state === 'waiting') ?? q.items.find(i => i.state === 'failed' && i.canRetry && !i.again) ?? null
  return item ? { q: change(q, item.n, { state: 'up', tries: 1, again: item.state === 'failed' || item.again, why: undefined }), item } : { q, item }
}
/** go on: the uploader is to go on with it where it stopped; else it stands aside and the next has its turn */
export function failed<F>(q: Queue<F>, why: string, canRetry: boolean): { q: Queue<F>; goOn: boolean } {
  const it = current(q)
  if (!it) return { q, goOn: false }
  if (canRetry && it.tries < TRIES) return { q: change(q, it.n, { tries: it.tries + 1 }), goOn: true }
  return { q: change(q, it.n, { state: 'failed', why, canRetry }), goOn: false }
}
export function finished<F extends Sized>(q: Queue<F>): { q: Queue<F>; n: number | null } {
  const it = current(q)
  return it ? { q: { ...q, items: q.items.filter(i => i !== it), done: q.done + 1, doneBytes: q.doneBytes + it.file.size }, n: it.n } : { q, n: null }
}
export const drop = <F>(q: Queue<F>, which: (i: QueueItem<F>) => boolean): Queue<F> => ({ ...q, items: q.items.filter(i => !which(i)) })
/** One tap: every failed one waits again */
export const retryAll = <F>(q: Queue<F>): Queue<F> => ({ ...q, items: q.items.map(i => i.state === 'failed' ? { ...i, state: 'waiting' as const, tries: 0, why: undefined } : i) })

/** How far all of it is. `loaded`: of the one going up */
export function whole<F extends Sized>(q: Queue<F>, loaded = 0, perSec: number | null = null) {
  const bad = q.items.filter(i => i.state === 'failed'), open = q.items.filter(i => i.state !== 'failed'), left = Math.max(0, open.reduce((a, i) => a + i.file.size, 0) - loaded), bytes = q.doneBytes + left + loaded
  return { all: q.done + q.items.length, at: Math.min(q.done + 1, q.done + q.items.length), done: q.done, failed: bad.length, busy: open.length > 0, percent: bytes ? Math.floor((q.doneBytes + loaded) / bytes * 100) : 0, secondsLeft: perSec ? left / perSec : null }
}
const list = (names: string[]) => names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')
/** What did not go up, the same reason once */
export function failedSays<F extends Sized>(q: Queue<F>): string[] {
  const by = new Map<string, string[]>()
  for (const i of q.items) if (i.state === 'failed') { const why = i.canRetry ? 'The connection broke off.' : i.why ?? 'It was refused.'; by.set(why, [...by.get(why) ?? [], i.file.name]) }
  return [...by].map(([why, names]) => `${names.length === 1 ? '1 clip' : `${names.length} clips`} did not upload (${list(names)}). ${why}`)
}

/** Where a clip that came up belongs: before the first that was picked after it. One that was moved by hand stays where it was put */
export function putIn(ids: string[], place: Map<string, number>, id: string, n: number): string[] {
  if (ids.includes(id)) return ids
  const at = ids.findIndex(x => (place.get(x) ?? -1) > n)
  return at < 0 ? [...ids, id] : [...ids.slice(0, at), id, ...ids.slice(at)]
}
/** The clip at `from` to place `to` (both from 0) */
export function move<T>(all: T[], from: number, to: number): T[] {
  const at = Math.max(0, Math.min(all.length - 1, to))
  if (from < 0 || from >= all.length || !Number.isInteger(at) || from === at) return all
  const out = [...all], [x] = out.splice(from, 1)
  out.splice(at, 0, x)
  return out
}
export const timeLeft = (s: number | null) => s == null ? '' : s < 60 ? 'under a minute left' : s < 3600 ? `about ${Math.ceil(s / 60)} min left` : `about ${Math.floor(s / 3600)} h ${Math.ceil(s % 3600 / 60)} min left`
