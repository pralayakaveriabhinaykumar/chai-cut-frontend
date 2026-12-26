// Copy of mobileR src/editor/subedit/__tests__/cutaway.test.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
/// <reference types="node" />
/**
 * Cutaways placed by hand (SubEditOptions.cutaways): at a moment the person chose, the clip shows the face they
 * tapped alone, then goes back to the plan as it was. Run: npm run test:subedit
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { shotAt, subEdit, tapAt } from '../index'
import { DEFAULT_OPTIONS, type Cast, type CastFrame, type PlanSection, type SubEditOptions } from '../types'

const PORTRAIT = 9 / 16
const opts = (o: Partial<SubEditOptions> = {}): SubEditOptions => ({ ...DEFAULT_OPTIONS, ...o })

/** n frames at 12 a second; each person's face per frame (null: not seen); p: the reading's number for them there */
function makeCast(n: number, people: Record<number, (i: number) => { x: number; y?: number; w?: number; p?: number } | null>, opt: { cuts?: number[]; talker?: number } = {}): Cast {
  const frames: CastFrame[] = Array.from({ length: n }, (_, i) => ({
    t: Math.round((i * 1000) / 12),
    s: Object.entries(people).flatMap(([id, f]) => {
      const b = f(i)
      const w = b?.w ?? 0.08
      return b ? [{ p: b.p ?? Number(id), x: b.x, y: b.y ?? 0.3, w, h: w * 1.6, m: Number(id) === opt.talker ? 0.1 + 0.08 * (i % 2) : 0.05, s: Number(id) === opt.talker ? 1 : -1, k: 'f' as const }] : []
    }),
  }))
  const ids = new Set(frames.flatMap((f) => f.s.map((s) => s.p)))
  return {
    version: 1, fps: 12, width: 1920, height: 1080, startMs: 0, endMs: Math.round((n * 1000) / 12), cuts: opt.cuts ?? [],
    voice: Array.from({ length: n }, () => 0.5),
    people: [...ids].map((id) => ({ id, seenMs: 5000, alive: true, bestMs: 0, bestBox: [0, 0, 0, 0] })),
    frames, timings: {},
  }
}

const covering = (r: { sections: PlanSection[] }, ms: number) => r.sections.find((s) => s.startMs <= ms && s.endMs > ms)!
const frameCrops = (sections: PlanSection[]) => {
  const out = new Map<number, string>()
  for (const s of sections) for (let k = 0; k <= s.to - s.from; k++) out.set(s.from + k, JSON.stringify(s.slots.map((sl) => [sl.person, sl.path[k]])))
  return out
}

// A speaker (0) and a guest (1) side by side for 10 s, the speaker talking
const stage = () => makeCast(120, { 0: () => ({ x: 0.3, w: 0.1 }), 1: () => ({ x: 0.6, w: 0.09 }) }, { talker: 0 })

test('no cutaways: the plan is exactly as before', () => {
  const c = stage()
  assert.deepEqual(subEdit(c, opts({ cutaways: [] }), PORTRAIT).sections, subEdit(c, opts(), PORTRAIT).sections)
})

test('a cutaway shows the tapped face alone, whole head, still, for its length; every other frame is as planned', () => {
  const c = stage()
  const here = shotAt(c, 4000, opts())!
  const tap = tapAt(c, here, 1, 4000, opts())!
  assert.equal(tap.p, 1)
  const plain = subEdit(c, opts(), PORTRAIT)
  const r = subEdit(c, opts({ cutaways: [tap], cutawayMs: 1200 }), PORTRAIT)
  const cut = r.sections.find((s) => s.cutaway)!
  assert.ok(cut, 'there is a cutaway')
  assert.equal(cut.cutaway!.who, 1)
  assert.equal(cut.layout, 'vertical')
  assert.equal(cut.slots[0].person, 1)
  assert.ok(Math.abs(cut.startMs - 4000) <= 84, `starts at the moment chosen (${cut.startMs})`)
  assert.ok(Math.abs(cut.endMs - cut.startMs - 1200) <= 90, `lasts its length (${cut.endMs - cut.startMs})`)
  const b = cut.slots[0].path[0]
  for (const q of cut.slots[0].path) assert.deepEqual(q, b, 'a still crop')
  // the guest's face and hair inside, the speaker's face not
  assert.ok(b.x <= 0.6 && b.x + b.w >= 0.69, 'the face across')
  assert.ok(b.y <= 0.3 - 0.55 * 0.144 && b.y + b.h >= 0.3 + 0.144, 'the whole head')
  assert.ok(b.x > 0.4, 'not the speaker')
  // outside the cutaway, every frame as planned
  const before = frameCrops(plain.sections), after = frameCrops(r.sections)
  for (const [i, v] of before) if (i < cut.from || i > cut.to) assert.equal(after.get(i), v, `frame ${i}`)
  // the sections still follow on from each other with no gap
  for (let k = 1; k < r.sections.length; k++) assert.equal(r.sections[k].startMs, r.sections[k - 1].endMs)
})

test('a cutaway is never a closer look than the single crops beside it', () => {
  const c = stage()
  const tap = tapAt(c, shotAt(c, 4000, opts())!, 1, 4000, opts())!
  const r = subEdit(c, opts({ cutaways: [tap], style: 'film' }), PORTRAIT)
  const cut = r.sections.find((s) => s.cutaway)!
  const singles = r.sections.filter((s) => !s.cutaway && s.layout === 'vertical')
  assert.ok(singles.length > 0)
  for (const s of singles) for (const q of s.slots[0].path) assert.ok(cut.slots[0].path[0].h >= q.h - 1e-6, 'no tighter than the speaker’s crop')
})

test('a cutaway stops at the camera cut, with no flash of the plan before it', () => {
  // cut at 5 s; tapped at 4.2 s for 1.2 s: it would run past the cut
  const c = makeCast(120, { 0: () => ({ x: 0.3, w: 0.1 }), 1: () => ({ x: 0.6, w: 0.09 }) }, { cuts: [5000], talker: 0 })
  const tap = tapAt(c, shotAt(c, 4200, opts())!, 1, 4200, opts())!
  const r = subEdit(c, opts({ cutaways: [tap] }), PORTRAIT)
  const cut = r.sections.find((s) => s.cutaway)!
  assert.equal(cut.endMs, 5000, 'ends on the cut')
  assert.ok(covering(r, 5100).startMs === 5000 && !covering(r, 5100).cutaway, 'the next shot as planned')
  // tapped at 4 s for 0.8 s: the 0.2 s left before the cut would flash, so the cutaway runs to the cut
  const early = tapAt(c, shotAt(c, 4000, opts())!, 1, 4000, opts())!
  const r2 = subEdit(c, opts({ cutaways: [early], cutawayMs: 800 }), PORTRAIT)
  assert.equal(r2.sections.find((s) => s.cutaway)!.endMs, 5000)
  // tapped 0.2 s before the cut: too short to see, so no cutaway (the panel says so when tapped)
  const tooLate = tapAt(c, shotAt(c, 4800, opts())!, 1, 4800, opts())!
  assert.ok(!subEdit(c, opts({ cutaways: [tooLate] }), PORTRAIT).sections.some((s) => s.cutaway))
})

test('the tapped face is followed by place when the reading changes its number', () => {
  // the guest is number 1 until 3 s, then number 7 (the same face); tapped at 2 s, cut to at 6 s
  const c = makeCast(120, { 0: () => ({ x: 0.3, w: 0.1 }), 1: (i) => ({ x: 0.6, w: 0.09, p: i < 36 ? 1 : 7 }) }, { talker: 0 })
  const tap = tapAt(c, shotAt(c, 2000, opts())!, 1, 2000, opts())!
  const r = subEdit(c, opts({ cutaways: [{ ...tap, atMs: 6000 }] }), PORTRAIT)
  const cut = r.sections.find((s) => s.cutaway)!
  assert.ok(cut, 'there is a cutaway')
  const b = cut.slots[0].path[0]
  assert.ok(b.x <= 0.6 && b.x + b.w >= 0.69 && b.x > 0.4, 'on the guest’s face')
})

test('a person not seen in the shot cannot be tapped, and two cutaways never overlap', () => {
  const c = makeCast(120, { 0: () => ({ x: 0.3, w: 0.1 }), 1: (i) => (i >= 60 ? { x: 0.6, w: 0.09 } : null) }, { cuts: [5000], talker: 0 })
  assert.equal(tapAt(c, shotAt(c, 2000, opts())!, 1, 2000, opts()), null)
  const t1 = tapAt(c, shotAt(c, 6000, opts())!, 1, 6000, opts())!
  const t2 = tapAt(c, shotAt(c, 6500, opts())!, 1, 6500, opts())!
  const r = subEdit(c, opts({ cutaways: [t1, t2] }), PORTRAIT)
  const cuts = r.sections.filter((s) => s.cutaway)
  for (let k = 1; k < cuts.length; k++) assert.ok(cuts[k].startMs >= cuts[k - 1].endMs)
  for (let k = 1; k < r.sections.length; k++) assert.equal(r.sections[k].startMs, r.sections[k - 1].endMs)
})
