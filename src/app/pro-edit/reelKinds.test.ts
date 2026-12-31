import test from 'node:test'
import assert from 'node:assert/strict'
import { changesOf, firstDraft, freeFor, laid, move, nudge, partsOf, played, slideTo, spanOf, startOf, swap, takeOut, titlesIn, totalOf, trim, wrongIn, type Done, type Draft } from './reelCuts'
import { beginnings, bringStep, cover, fewSteps, partWhy, saidIn, stepsOut, takeStep, uncover } from './reelKinds'
import { dance, steps, vlog, voice } from './reelKinds.fixture'

const ok = (d: Done): Draft => { assert.ok('draft' in d, 'why' in d ? d.why : ''); return d.draft }, no = (d: Done): string => { assert.ok('why' in d, JSON.stringify(d)); return d.why }
const FILL = { beat: true, fill: true }, FREE = { beat: false, fill: true }, SHORT = { beat: false, fill: false }, frames = (d: Draft) => d.cuts.map(c => c.frames), windows = (d: Draft) => d.cuts.map(c => c.window)

test('nothing done is nothing changed, and every kind opens as a list that can be made', () => { for (const p of [voice(), vlog(), dance(), steps()]) { assert.deepEqual(changesOf(p, firstDraft(p)), [], p.kind); assert.equal(wrongIn(p, firstDraft(p)), null, p.kind) } })

test('under a voice: always as long as the voice, edges from phrase to phrase, its two ends stay', () => {
  const p = voice(), d = firstDraft(p)
  assert.deepEqual(frames(ok(trim(p, d, 0, 'end', 100, FREE))), [100, 80, 90, 90]); assert.match(no(nudge(p, d, 0, 'end', 1, FILL)), /end of a phrase|cannot|too short/)
  assert.match(no(trim(p, d, 0, 'start', 10, FREE)), /begins with your voice/); assert.match(no(trim(p, d, 3, 'end', 350, FREE)), /ends with your voice/)
  const out = ok(takeOut(p, d, 1, FILL)); assert.deepEqual([totalOf(out), out.cuts.length], [360, 3]); assert.deepEqual(changesOf(p, out).slice(0, 1), ['1 shot out'])
  // (no film left beside it: said, and no shorter reel is made in its place)
  const tight = voice(); tight.cuts.forEach(c => { c.room = { start_ms: 500, end_ms: 3500 } }); assert.match(no(takeOut(tight, d, 1, FILL)), /every moment of your voice needs a picture/)
  assert.match(wrongIn(p, { ...d, cuts: d.cuts.slice(1) })!, /Your voice is 12\.0 s long and the shots are 9\.0 s/)
  assert.equal(saidIn(p, laid(p, d)[0]), 'w0 w1 w2 w3 w4 w5 w6 w7')
})
test('under a voice: a name goes with its shot; a moment too short, private or already seen is refused in words', () => {
  const p = voice(), d = firstDraft(p), at = (d: Draft) => titlesIn(p, d)[0]
  assert.deepEqual([at(d).from, at(d).frames], [100, 60]); assert.ok(at(ok(move(p, d, 1, 3, FILL))).from > 270); assert.equal(at(ok(swap(p, d, 1, 'e@1'))).gone, true)
  assert.match(no(swap(p, d, 1, 's@1')), /too short/); assert.match(no(swap(p, d, 1, 'l@1')), /private/i); assert.match(no(swap(p, d, 1, 'a@1')), /not there|in the reel already/)
  const twice = ok(slideTo(p, ok(swap(p, d, 1, 'e@1')), 1, 0)); assert.ok(wrongIn(p, twice) === null || /same moment/.test(wrongIn(p, twice)!))
})
test('a vlog: the speaker is always seen at the moment they are heard, wherever they stand', () => {
  const p = vlog(), d = firstDraft(p), inStep = (d: Draft) => { for (const c of played(laid(p, d))) if (c.window.startsWith('face')) { const want = c.from >= 270 ? 14000 + (c.from - 270) * 1000 / 30 : 1000 + c.from * 1000 / 30; assert.ok(Math.abs(c.parts[0].start_ms - want) < 40, `${c.from}: ${c.parts[0].start_ms}, heard ${want}`) } }
  inStep(d)
  const shown = ok(uncover(p, d, 3)); inStep(shown); assert.equal(wrongIn(p, shown), null); assert.equal(played(laid(p, shown)).filter(c => c.clip === 'v').at(-1)!.parts[0].start_ms, 14000, 'the other stretch of their speech')
  const all = [1, 1].reduce((d) => ok(uncover(p, d, d.cuts.findIndex(c => !c.window.startsWith('face')))), d); inStep(all); assert.equal(totalOf(all), 360)
  const over = ok(cover(p, d, 0, 'e@1', 30, [])); assert.deepEqual(windows(over).slice(0, 3), ['face0', 'e@1', 'face0']); assert.deepEqual([totalOf(over), wrongIn(p, over)], [360, null]); inStep(over); assert.ok(over.cuts[1].frames <= 45, 'no longer than its film')
  assert.deepEqual(changesOf(p, over), ['1 shot put in']); assert.deepEqual(windows(ok(uncover(p, over, 1))), windows(d), 'one place again')
})
test('a dance: a camera shows the moment that is heard after any change, and only where it was filming', () => {
  const p = dance(), d = firstDraft(p), off: Record<string, number> = { main: 0, phone: -1000 }, inStep = (d: Draft) => { for (const c of laid(p, d)) if (c.clip in off) assert.ok(Math.abs(c.parts[0].start_ms - (d.from_ms + c.from * 1000 / 30 + off[c.clip])) < 2, `${c.window} at ${c.from}`) }
  for (const x of [d, ok(trim(p, d, 0, 'end', 45, FILL)), ok(move(p, d, 0, 2, FILL)), ok(takeOut(p, d, 0, { beat: false, fill: false })), ok(swap(p, d, 0, 'cam1')), { ...d, from_ms: 3000 }]) { inStep(x); assert.equal(wrongIn(p, x), null) }
  assert.match(wrongIn(p, { ...ok(swap(p, d, 3, 'cam1')), from_ms: 5500 })!, /Shot 4: that camera was not filming/); assert.match(wrongIn(p, { ...d, from_ms: 15000 })!, /recording ends before that/)
  const at = beginnings(p, d); assert.ok(at.includes(2000) && at.every(x => (x - 2000) % 500 === 0) && Math.max(...at) === 12000, String(at))
  // the other camera, and a look over a part of one; back again it is as it was
  assert.ok(freeFor(p, d, 0).some(m => m.window === 'cam1') && !freeFor(p, d, 0).some(m => m.window === 'cam0')); const over = ok(cover(p, d, 3, 'look3s0', 190, [])); inStep(over); assert.equal(over.cuts.length, 6); assert.deepEqual(changesOf(p, ok(uncover(p, over, 4))), [])
  assert.match(wrongIn(p, { ...d, cuts: Array.from({ length: 61 }, () => ({ ...d.cuts[0], frames: 12 })) })!, /too many shots: 60/)
  // (one made with more than that can still be saved)
  const long = dance(); long.song!.seconds = 40; long.clips.main.duration_ms = 40_000; long.cuts = Array.from({ length: 70 }, (_, n) => ({ ...p.cuts[0], n, window: `${n}:cam0`, frames: 12 })); assert.equal(wrongIn(long, firstDraft(long)), null)
})
test('a tutorial: whole words, steps in their order, the result of a step stays while the step is in', () => {
  const p = steps(), d = firstDraft(p)
  const less = ok(nudge(p, d, 1, 'end', -1, SHORT)); assert.ok(less.cuts[1].frames < 120 && p.cuts[1].words!.every(w => { const e = spanOf(partsOf(p, less.cuts[1])).end_ms; return e <= w.start_ms + 60 || e >= w.end_ms - 1 }), 'no word is cut in two'); assert.deepEqual(changesOf(p, less), ['1 step changed']); assert.equal(totalOf(less), 600 - 120 + less.cuts[1].frames, 'the video is shorter')
  const gone = ok(takeStep(p, d, 'step1')); assert.deepEqual(windows(gone), ['opening', 'step0', 'step3']); assert.deepEqual(changesOf(p, gone), ['1 step out']); assert.equal(titlesIn(p, gone).find(t => t.text === 'Choose the size')!.gone, true)
  const last = titlesIn(p, gone).find(t => t.text === 'Press record')!; assert.deepEqual([last.from, last.scene!.data.n, last.scene!.data.of], [241, 2, 2], 'its title goes with it, and is counted anew')
  assert.deepEqual(stepsOut(p, gone).map(s => s.window), ['step1', 'step2']); const back = ok(bringStep(p, ok(bringStep(p, gone, 'step2')), 'step1')); assert.deepEqual(windows(back), ['opening', 'step0', 'step1', 'step1', 'step2', 'step3']); assert.equal(wrongIn(p, back), null); assert.match(no(trim(p, back, 4, 'end', 500, SHORT)), /comes back whole/); assert.deepEqual(changesOf(p, back), ['1 step back in'])
  assert.match(wrongIn(p, { ...d, cuts: [d.cuts[0], d.cuts[1], d.cuts[1], ...d.cuts.slice(2)] })!, /would say the same words/)
  // (the edge is past the result, the last whole word and its pause are not)
  const quiet = steps(); quiet.cuts[3].words!.splice(5, 3); assert.equal(wrongIn(quiet, d), null, 'as it was made'); assert.match(wrongIn(quiet, { ...d, cuts: d.cuts.map((c, i) => i === 3 ? { ...c, frames: 100 } : c) })!, /where its result is seen/)
  assert.equal(partWhy(p, d, 2), null); assert.match(partWhy(p, d, 3)!, /result/); assert.match(partWhy(p, d, 1)!, /all there is/); assert.match(wrongIn(p, ok(trim(p, d, 3, 'end', 400, SHORT)))!, /where its result is seen/)
  const one = ok(takeStep(p, ok(takeStep(p, d, 'step1')), 'step0')); assert.equal(fewSteps(p, one, 'step3'), true); assert.match(no(takeStep(p, one, 'step3')), /at least one step/); assert.equal(startOf(one, 1), 120)
})
