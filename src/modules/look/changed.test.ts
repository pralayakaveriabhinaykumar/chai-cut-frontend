// What enhancing did, shot by shot, and where it can be seen. Run: npx tsx --test src/modules/look/changed.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enhanceWith, type LookRead, type ReadKind } from '@/lib/shared/look'
import { changedShots, seenShots, stepAlong, whereNeeded, whichNeed } from './changed'

/** A 17³ table that lifts every colour by `by` grey levels */
const lift = (by: number) => { const b = Buffer.alloc(17 ** 3 * 3); let i = 0; for (let z = 0; z < 17; z++) for (let y = 0; y < 17; y++) for (let x = 0; x < 17; x++) for (const v of [x, y, z]) b[i++] = Math.min(255, Math.round(v / 16 * 255) + by); return b.toString('base64') }
const kind = (o: Partial<ReadKind> = {}): ReadKind => ({ faults: [], cast: null, light: null, depth: null, noise: 0, sharpen: 0, ...o })
// ten shots of a second: 2 a little dark, 6 very dark, 8 grainy; the others are good
const kinds = [kind(), kind({ faults: ['dark'], light: lift(8) }), kind({ faults: ['dark'], light: lift(60) }), kind({ faults: ['noise'], noise: 4 })]
const read: LookRead = { v: 2, start_ms: 0, end_ms: 10_000, mild: { cast: null, light: lift(4), depth: null }, kinds,
  shots: Array.from({ length: 10 }, (_, i) => ({ a: i * 1000, b: (i + 1) * 1000, kind: ({ 2: 1, 6: 2, 8: 3 } as Record<number, number>)[i] ?? 0, steady: null })) }
const straight = (ms: number) => ms
const on = (r: LookRead, steps = ['light', 'grain']) => { const e = enhanceWith(r, 0, 10_000, steps, 'normal')!; return () => e }

test('before the press: how many shots, and where the first one is on the timeline', () => {
  const seen = seenShots(read, 0, 10_000, straight), need = whichNeed(read, seen)
  assert.deepEqual(need.map(s => s.shot.a), [2000, 6000, 8000])
  assert.equal(whereNeeded(read, seen), '3 of 10 shots, first at 0:02. The other 7 are good as they are.')
  assert.equal(whereNeeded(read, seenShots(read, 0, 1000, straight)), null, 'one shot: nothing to say where')
})

test('most changed first; a good shot is not among them; the grain is known to show in the export only', () => {
  const c = changedShots(read, seenShots(read, 0, 10_000, straight), on(read))
  assert.deepEqual(c.map(s => s.shot.a), [2000, 6000, 8000], 'in the order of the clip')
  assert.equal(c.reduce((x, y) => (y.size > x.size ? y : x)).shot.a, 6000)
  assert.deepEqual(c.map(s => s.steps), [['light'], ['light'], ['grain']])
  assert.deepEqual(c.map(s => s.shows), [true, true, false])
})

test('asked for anyway: every shot is changed', () => {
  const good = { ...read, shots: read.shots.map(s => ({ ...s, kind: 0 })) }
  assert.equal(changedShots(good, seenShots(good, 0, 10_000, straight), on(good, ['light'])).length, 10)
})

test('after an edit: a shot is found where it is now; one cut out or covered by added footage is not counted', () => {
  // (the first four seconds taken out, and added footage over the video's seconds 8 to 9)
  const place = (ms: number) => (ms < 4000 || (ms >= 8000 && ms < 9000) ? null : ms - 4000), seen = seenShots(read, 0, 10_000, place)
  assert.equal(seen.length, 5)
  assert.equal(whereNeeded(read, seen), '1 of 5 shots, first at 0:02. The other 4 are good as they are.')
  assert.equal(changedShots(read, seen, on(read))[0].at, 2500)
  // (half of a shot cut out: the moment shown is in the half that is left)
  const half = seenShots(read, 0, 10_000, ms => (ms < 6700 ? null : ms - 6700))
  assert.equal(half[0].shot.a, 6000); assert.ok(half[0].ms >= 6700)
})

test('stepping goes to the next changed shot from the playhead, and round', () => {
  const c = changedShots(read, seenShots(read, 0, 10_000, straight), on(read)), at = (ms: number, d: 1 | -1) => stepAlong(c, ms, d)!.shot.a
  assert.deepEqual([at(100, 1), at(2500, 1), at(8500, 1)], [2000, 6000, 2000])
  assert.deepEqual([at(100, -1), at(6500, -1), at(9900, -1)], [8000, 2000, 8000])
  assert.equal(stepAlong([], 0, 1), null)
})
