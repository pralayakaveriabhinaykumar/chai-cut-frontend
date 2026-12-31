import test from 'node:test'
import assert from 'node:assert/strict'
import { changesOf, firstDraft, laid, move, setFx, setWay, wayOf, wrongIn, type Done, type Draft, type ReelPanel } from './reelCuts'
import { EFFECTS, FIRST_WAYS, WAYS, fxFor, fxWhy, seenAt, withFx } from './reelFx'

const panel = (): ReelPanel => ({ v: 1, fps: 30, from_ms: 0, reel_frames: 240, fonts: [], song: { name: 's', on: true, db: 0, seconds: 100, key: 'k', beats: Array.from({ length: 180 }, (_, i) => i * 500), beside: true }, clips: {}, moments: [], titles: [], end: null,
  cuts: Array.from({ length: 6 }, (_, n) => ({ n, window: `w${n}`, clip: `c${n}`, shot: 0, what: 's', frames: 40, parts: [{ start_ms: 3000, end_ms: 4333, frames: 40 }], x: [0.5, 0.5] as [number, number], box: [0, 0, 1, 1] as never, room: { start_ms: 100, end_ms: 9900 }, enter: n === 2 ? 'zoom' : 'cut', ...(n === 4 ? { fx: [{ id: 'strobe', at: [5] }] } : {}), ...(n === 5 ? { heard: true as const } : {}) })) })
const ok = (d: Done): Draft => { assert.ok(!('why' in d), (d as { why: string }).why); return (d as { draft: Draft }).draft }

test('a way in: only what was chosen is sent, and choosing the first one again is no change', () => {
  const p = panel(), d = firstDraft(p), x = ok(setWay(p, d, 1, 'flash'))
  assert.equal(x.cuts[1].enter, 'flash'); assert.ok(!('enter' in x.cuts[2])); assert.deepEqual(changesOf(p, x), ['1 shot comes in another way']); assert.deepEqual(ok(setWay(p, x, 1, 'cut')), d)
  // put first, a shot that came out of the one before it begins plainly
  const m = ok(move(p, d, 2, 0, { beat: true, fill: true })); assert.equal(wayOf(p, m, 0), 'cut'); assert.equal(laid(p, m)[0].enter, 'cut'); assert.ok(FIRST_WAYS.every(w => WAYS.some(([x]) => x === w)))
})
test('four flashes in a second: not done, and not sent', () => {
  const p = panel(); let d = firstDraft(p); d = { ...d, cuts: d.cuts.map(c => ({ ...c, frames: 12 })) }
  d = ok(setWay(p, d, 1, 'flash')); d = ok(setWay(p, d, 2, 'dip'))
  const y = ok(setWay(p, d, 5, 'flash')); assert.ok(y)
  const tight = { ...d, cuts: d.cuts.map(c => ({ ...c, frames: 8 })) }; const t = ok(setWay(p, tight, 3, 'light')), four = setWay(p, t, 4, 'flash'); assert.ok('why' in four && /three flashes/.test(four.why))
})
test('effects: on the beats, one of those that stop time, not where the shot is heard or too short', () => {
  const p = panel(), d = firstDraft(p), x = ok(setFx(p, d, 1, ['zoom_pulse', 'freeze']))
  assert.deepEqual(laid(p, x)[1].fx, [{ id: 'zoom_pulse', at: [5, 20] }, { id: 'freeze', at: [12] }]); assert.deepEqual(changesOf(p, x), ['1 shot with other effects'])
  assert.deepEqual(withFx(['grain', 'freeze'], 'photo'), ['grain', 'photo']); assert.deepEqual(withFx(['grain', 'freeze'], 'grain'), ['freeze'])
  assert.deepEqual(ok(setFx(p, ok(setFx(p, d, 4, [])), 4, ['strobe'])), d, 'off and on again: no change')
  assert.ok('why' in setFx(p, d, 5, ['reverse'])); assert.equal(fxWhy('grain', { frames: 40, enter: 'cut', heard: true }), null)
  // chosen, and the shot made too short for it after that: said before it is sent
  const y = { ...x, cuts: x.cuts.map((c, i) => i === 1 ? { ...c, frames: 14 } : c) }; assert.match(wrongIn(p, y)!, /Shot 2: The shot is too short for “Freeze”/)
  // (the same places as the worker's own test has)
  assert.deepEqual(fxFor(['photo', 'black', 'strobe'], undefined, { frames: 40, enter: 'flash', beats: [0, 15, 30] }), [{ id: 'photo', at: [12] }, { id: 'black', at: [37] }, { id: 'strobe', at: [15] }])
})
test('shown roughly: every way and effect ends as the plain picture', () => {
  for (const [w] of WAYS) { const s = seenAt(w, [], 38); assert.ok(Math.abs(s.near - 1) < 0.01 && Math.abs(s.x) < 0.01 && !s.white && !s.black && !s.turn && s.k === 38, w) }
  for (const id of EFFECTS) for (let k = 0; k < 60; k++) { const s = seenAt('cut', fxFor([id], undefined, { frames: 60, enter: 'cut', beats: [0, 15, 30, 45] }), k); assert.ok(s.k >= 0 && s.k <= k && s.near >= 1 && s.white <= 1, `${id} ${k}`) }
})
