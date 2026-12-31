import test from 'node:test'
import assert from 'node:assert/strict'
import { changesOf, firstDraft, laid, move, ownLook, pickSong, sendSong, songOf, startOf, setFx, setLook, setReelLook, setSpeed, setWay, speedOf, spanOf, totalOf, wayOf, wrongIn, type Done, type Draft, type ReelPanel } from './reelCuts'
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

test('speed: round the same moment, the length stays; as it was made is no change; too little film is said', () => {
  const p = panel(); p.clips = { c0: { title: '', duration_ms: 9000, width: 1, height: 1, fps: 24 } }; const d = firstDraft(p), mid = (d: Draft) => { const s = spanOf(laid(p, d)[1].parts); return (s.start_ms + s.end_ms) / 2 }
  for (const v of [0.5, 2, 3]) { const x = ok(setSpeed(p, d, 1, v)), s = spanOf(laid(p, x)[1].parts); assert.ok(Math.abs((s.end_ms - s.start_ms) / 1333 - v) < 0.01); assert.ok(Math.abs(mid(x) - mid(d)) < 3); assert.equal(totalOf(x), 240); assert.equal(speedOf(p, x.cuts[1]), v); assert.deepEqual(changesOf(p, x), ['1 shot slower or faster']); assert.deepEqual(ok(setSpeed(p, x, 1, null)), d) }
  assert.ok('why' in setSpeed(p, d, 0, 0.5)); assert.ok('why' in setSpeed(p, d, 5, 2), 'its sound is heard')
  p.cuts[1].room = { start_ms: 2500, end_ms: 5000 }; const y = setSpeed(p, d, 1, 3); assert.ok('why' in y && /film for 0\.8 s/.test(y.why), JSON.stringify(y))
  p.cuts[2].fx = [{ id: 'slow' }, { id: 'grain' }]; assert.equal(speedOf(p, d.cuts[2]), null); const z = ok(setSpeed(p, d, 2, 1)); assert.deepEqual(z.cuts[2].fx, ['grain']); assert.deepEqual(ok(setSpeed(p, z, 2, null)), d)
})

test('colours: the reel\'s, one shot\'s own, and back to no change', () => {
  const p = { ...panel(), look: 'auto', looks: ['auto', 'natural', 'bw_punch'] }; p.cuts[3].look = 'natural'; const d = firstDraft(p), x = setLook(p, setReelLook(p, d, 'bw_punch'), 1, 'natural')
  assert.deepEqual(laid(p, x).map(c => c.look), ['bw_punch', 'natural', 'bw_punch', 'natural', 'bw_punch', 'bw_punch']); assert.deepEqual(changesOf(p, x), ['the colours', '1 shot with other colours'])
  assert.deepEqual(setLook(p, setReelLook(p, x, 'auto'), 1, 'reel'), d); const y = setLook(p, d, 3, 'reel'); assert.equal(ownLook(p, y.cuts[3]), undefined); assert.equal(y.cuts[3].look, 'reel'); assert.deepEqual(setLook(p, y, 3, 'natural'), d)
})

test('another song: the same shots on its beats, the hit on its hit; its own again is no change; one that is sent has no beats yet', () => {
  const p = panel(), beats = Array.from({ length: 200 }, (_, i) => i * 400); p.cuts[3].drop = true; p.songs = [{ name: 'funk', moods: [], seconds: 80, bpm: 150, key: 'k', beats, downbeats: [0], drop_ms: 12_000 }]
  const d = firstDraft(p), x = ok(pickSong(p, d, 'funk')); assert.deepEqual(x.song, { on: true, db: 0, use: { name: 'funk' } }); assert.ok(Math.abs(x.from_ms + startOf(x, 3) * 1000 / 30 - 12_000) < 20); assert.ok(laid(p, x)[3].drop); assert.deepEqual(x.cuts.map(c => c.window), d.cuts.map(c => c.window)); assert.deepEqual(changesOf(p, x), ['another song']); assert.equal(wrongIn(p, x), null)
  for (let i = 1; i < 6; i++) { const t = x.from_ms + startOf(x, i) * 1000 / 30; assert.ok(Math.abs(t - Math.round(t / 400) * 400) < 20) }
  assert.equal(ok(pickSong(p, x, 's')).song.use, undefined); assert.ok('why' in pickSong(p, d, 'nope'))
  const s = sendSong(d, { key: 'k1', name: 'Naa paata' }); assert.equal(songOf(p, s)!.name, 'Naa paata'); assert.equal(wrongIn(p, s), null); assert.deepEqual(changesOf(p, s), ['another song']); assert.deepEqual(sendSong(s, null), d)
})

test('another song leaves a shot too short for the effect chosen on it: the effect goes and is said, the song stays', () => {
  const p = panel(), beats = Array.from({ length: 110 }, (_, i) => i * 700); p.songs = [{ name: 'funk', moods: [], seconds: 80, bpm: 86, key: 'k', beats, downbeats: [0], drop_ms: null }]
  const d0 = firstDraft(p), d: Draft = { ...d0, cuts: d0.cuts.map((c, i) => ({ ...c, frames: i === 1 ? 31 : c.frames, ...(i === 1 ? { fx: ['photo', 'grain'] } : {}) })) }, r = pickSong(p, d, 'funk')
  assert.ok('draft' in r); assert.deepEqual([r.draft.cuts[1].frames < 30, r.draft.cuts[1].fx], [true, ['grain']]); assert.match(r.note!, /“Photo” is off shot 2/); assert.equal(wrongIn(p, r.draft), null)
})
