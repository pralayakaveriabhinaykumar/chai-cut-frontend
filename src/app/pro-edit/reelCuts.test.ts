import test from 'node:test'
import assert from 'node:assert/strict'
import { beatsIn, changesOf, cutAt, dressed, filmAt, firstDraft, freeFor, laid, mostOf, move, nudge, partsOf, roomOf, sameDraft, slideTo, spanOf, startOf, swap, takeOut, titlesIn, totalOf, trim, trimmed, wrongIn, type Done, type Draft, type ReelPanel } from './reelCuts'

const scene = (id: string, kind: string, text: string) => ({ id, template: 'reel_title', duration_ms: 1500, width: 1080, height: 1920, look: { palette: { text: '#fff', accent: '#ff0' } }, data: { kind, style: 'poster', text, kicker: '' } })
/** Six shots of 30 pictures, each from a clip of its own (10 s), a beat every 15 pictures; the fourth lands on the hit */
const panel = (more: Partial<ReelPanel> = {}): ReelPanel => ({ v: 1, fps: 30, from_ms: 5000, reel_frames: 180, fonts: ['Anton-Regular'], song: { name: 's', on: true, db: 0, seconds: 100, key: 'k', beats: Array.from({ length: 180 }, (_, i) => i * 500), beside: true },
  clips: {}, cuts: Array.from({ length: 6 }, (_, n) => ({ n, window: `w${n}`, clip: `c${n}`, shot: 0, what: `shot ${n}`, frames: 30, parts: [{ start_ms: 3000, end_ms: 4000, frames: 30 }], x: [0.5, 0.5] as [number, number], box: [0, 0, 1, 1] as never, room: { start_ms: 100, end_ms: 9900 }, ...(n === 3 ? { drop: true as const } : {}) })),
  moments: [{ window: 'm1', clip: 'c9', shot: 0, what: 'sea', start_ms: 2000, end_ms: 4000, room: { start_ms: 100, end_ms: 9900 }, x: [0.5, 0.5], box: [0, 0, 1, 1] }, { window: 'm2', clip: 'c8', shot: 0, what: 'car', start_ms: 0, end_ms: 900, room: { start_ms: 0, end_ms: 900 }, x: [0.5, 0.5], box: [0, 0, 1, 1], lock: 'private' }, { window: 'm3', clip: 'c7', shot: 0, what: 'blink', start_ms: 0, end_ms: 300, room: { start_ms: 0, end_ms: 300 }, x: [0.5, 0.5], box: [0, 0, 1, 1] }],
  titles: [{ n: 0, kind: 'opening', from: 4, frames: 40, on: true, text: 'Goa', kicker: '', font: null, color: null, spot: 'low', scene: scene('title0', 'opening', 'Goa') }, { n: 1, kind: 'place', from: 64, frames: 26, on: true, text: 'Baga', kicker: '', font: null, color: null, spot: 'low', scene: scene('title1', 'place', 'Baga') }], end: null, ...more })
const BEAT = { beat: true, fill: true }, FREE = { beat: false, fill: true }, SHORT = { beat: true, fill: false }
const ok = (d: Done): { draft: Draft; note?: string } => { assert.ok(!('why' in d), (d as { why: string }).why); return d as { draft: Draft } }
const no = (d: Done, why: RegExp) => { assert.ok('why' in d, 'it should not be done'); assert.match(d.why, why) }
const frames = (d: Draft) => d.cuts.map(c => c.frames).join(' '), span = (p: ReelPanel, d: Draft, i: number) => { const s = spanOf(partsOf(p, d.cuts[i])); return [s.start_ms, s.end_ms] }
/** True of every list: its film is as long as it is, inside its room, and no film is seen twice */
const sound = (p: ReelPanel, d: Draft) => { for (const [i, c] of laid(p, d).entries()) { assert.equal(c.parts.reduce((a, x) => a + x.frames, 0), c.frames); const s = spanOf(c.parts); assert.ok(s.start_ms >= c.room.start_ms - 1 && s.end_ms <= c.room.end_ms + 1, `shot ${i + 1} in its room`); for (const o of laid(p, d).slice(0, i)) if (o.clip === c.clip) { const b = spanOf(o.parts); assert.ok(Math.min(s.end_ms, b.end_ms) - Math.max(s.start_ms, b.start_ms) <= 60, `shots ${o.i + 1} and ${i + 1} show the same film`) } } }

test('as it was made: nothing changed, nothing wrong, every cut its own film', () => {
  const p = panel(), d = firstDraft(p)
  assert.ok(sameDraft(d, firstDraft(p))); assert.deepEqual(changesOf(p, d), []); assert.equal(wrongIn(p, d), null)
  for (const [i, c] of laid(p, d).entries()) assert.equal(c.parts, p.cuts[i].parts)
  assert.deepEqual([cutAt(d, 0), cutAt(d, 29), cutAt(d, 30), cutAt(d, 999)], [0, 0, 1, 5]); assert.deepEqual(beatsIn(p, d).slice(0, 3), [15, 30, 45])
})
test('an edge goes to the next beat, and the shot beside it gives or takes the time: the reel stays as long as it is', () => {
  const p = panel(), d = firstDraft(p), x = ok(trim(p, d, 1, 'end', 72, BEAT)).draft
  assert.equal(frames(x), '30 45 15 30 30 30'); assert.equal(totalOf(x), 180); assert.deepEqual([span(p, x, 1), span(p, x, 2)], [[3000, 4500], [3500, 4000]]); sound(p, x)
  const y = ok(trim(p, d, 1, 'start', 17, BEAT)).draft; assert.equal(frames(y), '15 45 30 30 30 30'); assert.deepEqual(span(p, y, 1), [2500, 4000])
  assert.ok(sameDraft(ok(trim(p, d, 1, 'end', 62, BEAT)).draft, d), 'not far enough for another beat: nothing')
  assert.equal(frames(ok(trim(p, d, 1, 'end', 62, FREE)).draft), '30 32 28 30 30 30')
  assert.equal(frames(ok(nudge(p, d, 1, 'end', -1, BEAT)).draft), '30 15 45 30 30 30'); assert.equal(frames(ok(nudge(p, d, 1, 'end', 1, FREE)).draft), '30 33 27 30 30 30')
  assert.deepEqual(changesOf(p, x), ['2 shots longer or shorter'])
})
test('the reel gets shorter: the others move up, and the shot on the song\'s big moment stays on it', () => {
  const p = panel(), d = firstDraft(p), x = ok(nudge(p, d, 1, 'end', -1, SHORT)).draft
  assert.equal(frames(x), '30 15 30 30 30 30'); assert.equal(totalOf(x), 165)
  const at = (d: Draft) => d.from_ms + startOf(d, 3) * 1000 / 30; assert.equal(at(x), at(d)); assert.equal(x.from_ms, 5500)
  assert.equal(ok(nudge(p, d, 4, 'end', -1, SHORT)).draft.from_ms, 5000, 'after it: the song stays')
  assert.equal(frames(ok(trim(p, d, 5, 'end', 150 + 15, SHORT)).draft), '30 30 30 30 30 15')
  // (no song before its start)
  const early = panel({ from_ms: 200 }); assert.equal(ok(nudge(early, firstDraft(early), 1, 'end', 1, SHORT)).draft.from_ms, 200)
})
test('what cannot be done says why', () => {
  const p = panel(), d = firstDraft(p)
  no(trim(p, d, 5, 'end', 170, BEAT), /last shot ends the reel/); no(trim(p, d, 0, 'start', 10, FREE), /first shot opens the reel/)
  no(trim(p, ok(trim(p, d, 1, 'end', 42, FREE)).draft, 1, 'end', 36, FREE), /cannot be shorter than 0\.4 s/)
  const quick = ok(nudge(p, d, 1, 'end', 1, BEAT)).draft; no(nudge(p, quick, 1, 'end', 1, BEAT), /Shot 3 is too short to give a whole beat/)
  const short = panel(); short.cuts[1].room = { start_ms: 2900, end_ms: 4100 }; const s = firstDraft(short)
  no(nudge(short, s, 1, 'end', 1, BEAT), /as far as the next beat/); assert.equal(frames(ok(trim(short, s, 1, 'end', 72, FREE)).draft), '30 36 24 30 30 30')
  short.cuts[1].room = { start_ms: 3000, end_ms: 4000 }; short.cuts[1].lock = 'Something private may be read here.'; no(nudge(short, s, 1, 'end', 1, BEAT), /private/); no(nudge(short, s, 2, 'start', 1, BEAT), /cannot take the time: something private/)
})
test('taken out: the shots beside it take its time; without film for that the reel is shorter, and says so', () => {
  const p = panel(), d = firstDraft(p), x = ok(takeOut(p, d, 2, BEAT)); assert.equal(frames(x.draft), '30 60 30 30 30'); sound(p, x.draft); assert.equal(x.note, undefined)
  assert.equal(frames(ok(takeOut(p, d, 0, BEAT)).draft), '60 30 30 30 30'); assert.equal(frames(ok(takeOut(p, d, 5, BEAT)).draft), '30 30 30 30 60')
  assert.equal(frames(ok(takeOut(p, d, 2, SHORT)).draft), '30 30 30 30 30')
  const tight = panel(); for (const c of tight.cuts) c.room = { start_ms: 3000, end_ms: 4000 }
  const y = ok(takeOut(tight, firstDraft(tight), 2, BEAT)); assert.equal(totalOf(y.draft), 150); assert.match(y.note!, /shorter now/)
  let few = d; for (let i = 0; i < 3; i++) few = ok(takeOut(p, few, 1, BEAT)).draft; no(takeOut(p, few, 0, BEAT), /at least 3/)
})
test('moved: the places keep their lengths, and a shot too short for its place keeps its own', () => {
  const p = panel(), d = ok(trim(p, firstDraft(p), 0, 'end', 45, BEAT)).draft, x = ok(move(p, d, 2, 0, BEAT))
  assert.deepEqual(x.draft.cuts.map(c => c.n), [2, 0, 1, 3, 4, 5]); assert.equal(frames(x.draft), '45 15 30 30 30 30'); sound(p, x.draft)
  assert.equal(frames(ok(move(p, d, 2, 0, SHORT)).draft), '30 45 15 30 30 30')
  assert.deepEqual([laid(p, d), laid(p, ok(move(p, d, 3, 5, BEAT)).draft)].map(l => l.flatMap(c => c.drop ? [c.i] : [])), [[3], [3]], 'the big moment is the song\'s, not the shot\'s')
  p.cuts[2].room = { start_ms: 3000, end_ms: 4000 }; const y = ok(move(p, d, 2, 0, BEAT)); assert.equal(frames(y.draft), '30 45 15 30 30 30'); assert.match(y.note!, /kept its own length/)
})
test('another moment: as long as the one before; not twice, not a private one, not a blink', () => {
  const p = panel(), d = firstDraft(p), x = ok(swap(p, d, 2, 'm1')).draft; assert.deepEqual([span(p, x, 2), x.cuts[2].frames], [[2000, 3000], 30]); assert.deepEqual(changesOf(p, x), ['1 shot swapped'])
  no(swap(p, d, 2, 'm2'), /private/); no(swap(p, d, 2, 'm3'), /too short/); no(swap(p, x, 3, 'm1'), /already/); no(swap(p, d, 1, 'zz'), /not there/)
  assert.deepEqual(freeFor(p, x, 3).map(m => m.window), ['m2', 'm3']); assert.ok(sameDraft(ok(swap(p, x, 2, 'w2')).draft, d), 'and back')
  // (its place\'s name does not stay over another picture)
  assert.ok(titlesIn(p, x).find(t => t.text === 'Baga')!.gone)
})
test('begun elsewhere, never outside its shot or into another cut of it', () => {
  const p = panel(); p.cuts[4].clip = 'c1'; p.cuts[4].parts = [{ start_ms: 6000, end_ms: 7000, frames: 30 }]
  const d = firstDraft(p); assert.deepEqual(roomOf(p, d, 1), { start_ms: 100, end_ms: 6000 }); assert.deepEqual(roomOf(p, d, 4), { start_ms: 4000, end_ms: 9900 })
  assert.deepEqual(span(p, ok(slideTo(p, d, 1, 99_000)).draft, 1), [5000, 6000]); assert.deepEqual(span(p, ok(slideTo(p, d, 1, -5)).draft, 1), [100, 1100]); assert.equal(mostOf(p, d, 1), 177)
  const x = ok(slideTo(p, d, 1, 5000)).draft, y = ok(trim(p, x, 1, 'end', 75, BEAT)).draft; assert.deepEqual(span(p, y, 1), [4500, 6000], 'longer at its end with no film there: it begins earlier'); sound(p, y)
})
test('a long run of changes at random never makes a list that cannot be: film as long as its cut, in its room, none twice', () => {
  let seed = 7; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  for (let run = 0; run < 40; run++) {
    const p = panel(); p.cuts.forEach((c, k) => { c.clip = `c${k % 3}`; c.parts = [{ start_ms: 1000 + 1500 * k, end_ms: 1800 + 1500 * k, frames: 20 }, { start_ms: 1800 + 1500 * k, end_ms: 2000 + 1500 * k, frames: 10 }] })
    let d = firstDraft(p)
    for (let k = 0; k < 40; k++) {
      const i = rnd(d.cuts.length), way = { beat: !!rnd(2), fill: !!rnd(3) }, r = [() => trim(p, d, i, rnd(2) ? 'end' : 'start', rnd(200), way), () => nudge(p, d, i, rnd(2) ? 'end' : 'start', rnd(2) ? 1 : -1, way), () => d.cuts.length > 4 ? takeOut(p, d, i, way) : move(p, d, i, 0, way), () => move(p, d, i, rnd(d.cuts.length), way), () => slideTo(p, d, i, rnd(9000)), () => swap(p, d, i, 'm1')][rnd(6)](), was = totalOf(d), fill = way.fill
      if ('why' in r) { assert.ok(r.why.length > 10); continue }
      d = r.draft; assert.ok(d.cuts.every(c => Number.isInteger(c.frames) && Number.isInteger(c.skip) && Number.isInteger(c.slide_ms) && c.frames >= LEAST_SEEN), JSON.stringify(d.cuts)); if (fill && !r.note) assert.equal(totalOf(d), was); assert.ok(d.from_ms >= 0); sound(p, d)
    }
  }
})
const LEAST_SEEN = 12
test('the words: a place\'s name goes with its shot; what was chosen is on the scene, and what was not is as it was', () => {
  const p = panel(), d = ok(move(p, firstDraft(p), 2, 4, BEAT)).draft, t = titlesIn(p, d)[1]; assert.equal(t.from, 124)
  const s = p.titles[0].scene; assert.deepEqual(dressed(s, p.titles[0], 45), s)
  const y = dressed(s, { text: 'Goa in June', kicker: '', font: 'Anton-Regular', color: '#FF0000', spot: 'mid' }, 40); assert.deepEqual([y.look.head_font, y.look.palette.text, y.data.mid, y.data.accent, y.data.own], ['Anton-Regular', '#FF0000', true, 2, true])
  assert.deepEqual(changesOf(p, { ...firstDraft(p), titles: [{ ...firstDraft(p).titles[0], on: false }, firstDraft(p).titles[1]] }), ['words'])
})
test('the moment shown at a picture, through slow motion too', () => { const p = trimmed([{ start_ms: 0, end_ms: 1000, frames: 30 }, { start_ms: 1000, end_ms: 1500, frames: 30 }], 0, 60); assert.deepEqual([filmAt(p, 0).ms, filmAt(p, 30).ms, Math.round(filmAt(p, 30).rate * 100), filmAt(p, 45).ms], [0, 1000, 50, 1250]) })
