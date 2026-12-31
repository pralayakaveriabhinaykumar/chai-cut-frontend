// Copy of mobileR src/editor/subedit/__tests__/auto.test.ts @ f258f53 (scripts/sync-subedit.mjs), with TWO WEBSITE TESTS added (31 Dec 2026: hands resting together, sitting face to face; marked below). KEEP IN STEP: change it in mobileR, never here.
/// <reference types="node" />
/**
 * Automatic cutaways (auto.ts): a second or two on the guest beside the speaker when they fold their hands, raise a
 * hand, the crowd reacts, or the speaker turns to them; then back. Run: npm run test:subedit
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { subEdit } from '../index'
import { DEFAULT_OPTIONS, type Cast, type CastFrame, type PlanSection, type SubEditOptions } from '../types'

const PORTRAIT = 9 / 16
const opts = (o: Partial<SubEditOptions> = {}): SubEditOptions => ({ ...DEFAULT_OPTIONS, style: 'film', ...o })
const ms = (i: number) => Math.round((i * 1000) / 12)

interface Face { x: number; y?: number; w?: number; q?: number; yw?: number }
/** n frames at 12 a second: the speaker (0) talking, others quiet; hands (Frame.hp rows) and the crowd as given */
function makeCast(n: number, people: Record<number, (i: number) => Face | null>, more: { hp?: (i: number) => number[][]; crowd?: number[][]; cuts?: number[] } = {}): Cast {
  const frames: CastFrame[] = Array.from({ length: n }, (_, i) => ({
    t: ms(i),
    s: Object.entries(people).flatMap(([id, f]) => {
      const b = f(i)
      const w = b?.w ?? 0.08
      const talker = id === '0'
      return b ? [{ p: Number(id), x: b.x, y: b.y ?? 0.3, w, h: w * 1.6, m: talker ? 0.1 + 0.08 * (i % 2) : 0.05, s: talker ? 1 : -1, k: 'f' as const, q: b.q, yw: b.yw }] : []
    }),
    ...(more.hp && i % 3 === 0 ? { hp: more.hp(i) } : {}),
  }))
  return {
    version: 1, fps: 12, width: 1920, height: 1080, startMs: 0, endMs: ms(n), cuts: more.cuts ?? [],
    voice: Array.from({ length: n }, () => 0.5),
    people: Object.keys(people).map((id) => ({ id: Number(id), seenMs: 5000, alive: true, bestMs: 0, bestBox: [0, 0, 0, 0] })),
    frames, timings: {}, crowd: more.crowd,
  }
}

// The guest (1) at x 0.6, face 0.09 wide (0.144 tall, chin at 0.444): their shoulders just below
const guestHands = (apart: number, lift: number, up = -0.5) => [0.645, 0.48, 0.12, apart, lift, up, 0.645, 0.55]
const between = (a: number, b: number) => (i: number) => ms(i) >= a && ms(i) <= b
const cutaways = (r: { sections: PlanSection[] }) => r.sections.filter((s) => s.cutaway)
const speaker = () => ({ x: 0.3, w: 0.1 })
const guest = () => ({ x: 0.6, w: 0.09 })

test('a guest folding their hands (namaste) gets a cutaway, then back to the speaker', () => {
  const folded = between(4000, 5500)
  const c = makeCast(144, { 0: speaker, 1: guest }, { hp: (i) => (folded(i) ? [guestHands(0.3, 0.7)] : [guestHands(1.4, -0.3)]) })
  const r = subEdit(c, opts(), PORTRAIT)
  const cut = cutaways(r)
  assert.equal(cut.length, 1)
  assert.equal(cut[0].cutaway!.who, 1)
  assert.equal(cut[0].cutaway!.auto, 'hands')
  assert.ok(cut[0].startMs >= 4000 && cut[0].startMs <= 4400, `on the gesture (${cut[0].startMs})`)
  const len = cut[0].endMs - cut[0].startMs
  assert.ok(len >= 1150 && len <= 2300, `a second or two (${len})`)
  const b = cut[0].slots[0].path[0]
  assert.ok(b.x <= 0.6 && b.x + b.w >= 0.69 && b.x > 0.4, 'on the guest, not the speaker')
  // back to the speaker after it
  const after = r.sections.find((s) => s.startMs === cut[0].endMs)!
  assert.equal(after.slots[0].person, 0)
})

test('crossed arms and hands clasped low are not a namaste', () => {
  const c = makeCast(144, { 0: speaker, 1: guest }, { hp: () => [guestHands(0.4, 0.02)] })
  assert.equal(cutaways(subEdit(c, opts(), PORTRAIT)).length, 0)
  const low = makeCast(144, { 0: speaker, 1: guest }, { hp: () => [guestHands(0.3, -0.4)] })
  assert.equal(cutaways(subEdit(low, opts(), PORTRAIT)).length, 0)
})

// WEBSITE CHANGE (31 Dec 2026, sent to Raj): QA clip a7e6a551, the listener with his fingers clasped at the chest all along
test('a guest sitting with the fingers clasped at the chest all shot is not making a namaste', () => {
  const apart = [0.45, 0.55, 0.6, 0.48, 0.58, 0.52]
  const c = makeCast(144, { 0: speaker, 1: guest }, { hp: (i) => [guestHands(apart[(i / 3) % apart.length], 0.8)] })
  assert.equal(cutaways(subEdit(c, opts(), PORTRAIT)).length, 0)
  // the same guest raising a hand is still a reaction
  const wave = makeCast(144, { 0: speaker, 1: guest }, { hp: (i) => [guestHands(apart[(i / 3) % apart.length], 0.8, between(4000, 5500)(i) ? 1.2 : -0.5)] })
  const cut = cutaways(subEdit(wave, opts(), PORTRAIT))
  assert.equal(cut.length, 1)
  assert.equal(cut[0].cutaway!.auto, 'raised')
})

test('the crowd clapping cuts to the guest, never to a face printed on the backdrop', () => {
  const crowd = Array.from({ length: 24 }, (_, k) => [k * 500, k === 10 || k === 11 ? 0.8 : 0.05, 0, 0, 0, 0])
  // a big soft face high up (the backdrop) and the real guest beside the speaker
  const c = makeCast(144, { 0: () => ({ ...speaker(), q: 4000 }), 1: () => ({ ...guest(), q: 1500 }), 2: () => ({ x: 0.75, y: 0.0, w: 0.12, q: 60 }) }, { crowd })
  const cut = cutaways(subEdit(c, opts(), PORTRAIT))
  assert.equal(cut.length, 1)
  assert.equal(cut[0].cutaway!.who, 1)
  assert.equal(cut[0].cutaway!.auto, 'crowd')
  // with only the backdrop face beside the speaker, nobody to cut to
  const alone = makeCast(144, { 0: () => ({ ...speaker(), q: 4000 }), 2: () => ({ x: 0.75, y: 0.0, w: 0.12, q: 60 }) }, { crowd })
  assert.equal(cutaways(subEdit(alone, opts(), PORTRAIT)).length, 0)
})

test('a small face in the background is never a guest', () => {
  const c = makeCast(144, { 0: speaker, 1: () => ({ x: 0.6, w: 0.035 }) }, { hp: () => [[0.618, 0.42, 0.05, 0.3, 0.7, -0.5, 0.618, 0.47]] })
  assert.equal(cutaways(subEdit(c, opts(), PORTRAIT)).length, 0)
})

test('the speaker turning to the guest for a while, talking, shows the guest', () => {
  const turned = between(3000, 5000)
  const c = makeCast(144, { 0: (i) => ({ ...speaker(), yw: turned(i) ? 30 : -5 }), 1: guest })
  const cut = cutaways(subEdit(c, opts(), PORTRAIT))
  assert.equal(cut.length, 1)
  assert.equal(cut[0].cutaway!.auto, 'turn')
  assert.equal(cut[0].cutaway!.who, 1)
  // turned the other way (away from the guest): nothing
  const away = makeCast(144, { 0: (i) => ({ ...speaker(), yw: turned(i) ? -30 : 5 }), 1: guest })
  assert.equal(cutaways(subEdit(away, opts(), PORTRAIT)).length, 0)
})

// WEBSITE CHANGE (31 Dec 2026, sent to Raj): QA clip a7e6a551, two people sitting face to face
test('a speaker facing the guest all shot (sitting face to face) is not turning to them', () => {
  const c = makeCast(144, { 0: (i) => ({ ...speaker(), yw: 50 + (i % 5) }), 1: guest })
  assert.equal(cutaways(subEdit(c, opts(), PORTRAIT)).length, 0)
})

test('the speaker keeps the screen between two, none right after a camera cut, and off means off', () => {
  // two namastes 2 s apart: one cutaway
  const folded = (i: number) => between(3000, 3800)(i) || between(5800, 6600)(i)
  const c = makeCast(144, { 0: speaker, 1: guest }, { hp: (i) => (folded(i) ? [guestHands(0.3, 0.7)] : []) })
  assert.equal(cutaways(subEdit(c, opts(), PORTRAIT)).length, 1)
  // a camera cut at 3 s with the gesture right on it: moved later, still on the gesture
  const cut = makeCast(144, { 0: speaker, 1: guest }, { hp: (i) => (between(3000, 4500)(i) ? [guestHands(0.3, 0.7)] : []), cuts: [3000] })
  const k = cutaways(subEdit(cut, opts(), PORTRAIT))
  assert.equal(k.length, 1)
  assert.ok(k[0].startMs >= 3800, `not straight after the cut (${k[0].startMs})`)
  // turned off, or taken out: none, and the plan is as without the signals
  const plain = makeCast(144, { 0: speaker, 1: guest })
  assert.deepEqual(subEdit(c, opts({ autoCutaways: false }), PORTRAIT).sections, subEdit(plain, opts(), PORTRAIT).sections)
  const one = cutaways(subEdit(c, opts(), PORTRAIT))[0]
  assert.equal(cutaways(subEdit(c, opts({ skipCutaways: [one.startMs] }), PORTRAIT)).length, 1, 'the next one may take its place')
  assert.notEqual(cutaways(subEdit(c, opts({ skipCutaways: [one.startMs] }), PORTRAIT))[0].startMs, one.startMs)
})

test('where the plan already shows the guest (a split), no cutaway to them', () => {
  const folded = between(4000, 5500)
  const c = makeCast(144, { 0: speaker, 1: guest }, { hp: (i) => (folded(i) ? [guestHands(0.3, 0.7)] : []) })
  const r = subEdit(c, opts({ style: 'auto', follow: 'people' }), PORTRAIT)
  for (const s of cutaways(r)) assert.fail(`cut to ${s.cutaway!.who} while ${r.sections.map((x) => x.layout).join(',')}`)
})
