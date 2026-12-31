import { ENHANCE_N, enhanceTable, enhanceTables, holds, lab, noiseAt, sharpenAt, through, type EnhanceChoice, type EnhanceStepId, type Fault, type LookRead, type ReadShot } from '@/lib/shared/look'
import { msToLabel } from '@/modules/editor/utils'

/**
 * What enhancing did and where it can be seen: the panel says it before the press and shows it after. Most shots of a good clip need nothing,
 * so a press with the playhead on one of those looked like nothing had happened (owner, 31 Dec 2026).
 */

/** A shot that can be seen in the clip as it is now: `ms` a moment of it in the video, `at` that moment on the timeline */
export interface SeenShot { shot: ReadShot; ms: number; at: number }
/** `size`: how much its colours change (mean ΔE), and a little for the rest. `shows`: it can be seen before the export */
export interface ChangedShot extends SeenShot { steps: EnhanceStepId[]; size: number; shows: boolean }

/** The shots inside [from, to] of the video. `place`: where a moment of the video is on the timeline; null: cut out, or something else shows there */
export function seenShots(r: LookRead, from: number, to: number, place: (ms: number) => number | null): SeenShot[] {
  return r.shots.flatMap(shot => {
    const a = Math.max(shot.a, from), b = Math.min(shot.b, to)
    if (b <= a) return []
    for (const k of [0.5, 0.25, 0.75, 0.1, 0.9]) { const ms = a + (b - a) * k, at = place(ms); if (at !== null) return [{ shot, ms, at }] }
    return []
  }).sort((x, y) => x.at - y.at)
}

const FAULT: Record<Fault, EnhanceStepId> = { dark: 'light', washed: 'depth', yellow: 'cast', orange: 'cast', green: 'cast', blue: 'cast', pink: 'cast', noise: 'grain', soft: 'sharp' }
/** The ones something was found in (for one step, or any) */
export const whichNeed = (r: LookRead, seen: SeenShot[], step?: EnhanceStepId): SeenShot[] =>
  seen.filter(({ shot }) => [...r.kinds[shot.kind].faults.map(f => FAULT[f]), ...(shot.steady?.shaky ? ['steady' as const] : [])].some(s => !step || s === step))
/** "6 of 58 shots, first at 0:12. The other 52 are good as they are."; null: one shot, or nothing found */
export function whereNeeded(r: LookRead, seen: SeenShot[]): string | null {
  const need = whichNeed(r, seen), rest = seen.length - need.length
  if (seen.length < 2 || !need.length) return null
  return `${need.length} of ${seen.length} shots, first at ${msToLabel(need[0].at)}.${rest ? ` The other ${rest === 1 ? 'one is good as it is' : `${rest} are good as they are`}.` : ''}`
}

// (greys, skin, leaves and sky, dark to bright: what a table does to them is what it does to a picture)
const COLOURS = [0.12, 0.3, 0.5, 0.75].flatMap(v => [[v, v, v], [v, v * 0.78, v * 0.66], [v * 0.7, v, v * 0.6], [v * 0.65, v * 0.85, v]] as [number, number, number][])
const sizes = new WeakMap<object, Map<string, number>>()
function sizeOf(r: LookRead, kind: number, e: EnhanceChoice): number {
  const own = sizes.get(r) ?? new Map<string, number>(), key = `${kind}|${JSON.stringify(e)}`
  sizes.set(r, own)
  let n = own.get(key)
  if (n === undefined) {
    const laid = enhanceTables(r, r.kinds[kind], e), t = laid.length ? enhanceTable(laid, e.strength) : null
    n = t ? COLOURS.reduce((s, c) => { const x = lab(c), y = lab(through(t, ENHANCE_N, c)); return s + Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) }, 0) / COLOURS.length : 0
    own.set(key, n)
  }
  return n
}
/** The shots a choice changes, in the order of the clip. `on`: what is on at a moment of the video */
export function changedShots(r: LookRead, seen: SeenShot[], on: (ms: number) => EnhanceChoice | null): ChangedShot[] {
  return seen.flatMap(s => {
    const e = on(s.ms), k = r.kinds[s.shot.kind]
    if (!e) return []
    const steps: EnhanceStepId[] = (['light', 'depth', 'cast'] as const).filter(x => e.steps.includes(x) && (k[x] || (e.anyway.includes(x) && r.mild[x])))
    const sharp = sharpenAt(k, e) > 0, steady = holds(s.shot, e)
    if (noiseAt(k, e) > 0) steps.push('grain')
    if (sharp) steps.push('sharp')
    if (steady) steps.push('steady')
    return steps.length ? [{ ...s, steps, size: sizeOf(r, s.shot.kind, e) + (sharp ? 0.5 : 0) + (steady ? 0.5 : 0), shows: steps.some(x => x !== 'grain') }] : []
  })
}
/** The next (1) or the one before (-1) from a moment of the timeline, round the ends */
export function stepAlong(c: ChangedShot[], at: number, d: 1 | -1): ChangedShot | null {
  if (!c.length) return null
  // (standing in one of them: from that one)
  const here = c.findIndex(s => at >= s.at - (s.ms - s.shot.a) && at < s.at + (s.shot.b - s.ms))
  if (here >= 0) return c[(here + d + c.length) % c.length]
  return d === 1 ? c.find(s => s.at > at) ?? c[0] : [...c].reverse().find(s => s.at < at) ?? c[c.length - 1]
}
