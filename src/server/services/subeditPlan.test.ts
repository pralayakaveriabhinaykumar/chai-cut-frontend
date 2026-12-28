// Sub-edit planned on the server (subeditPlan.ts): the same plan the browser used to make, what the page may see,
// the choices a page sends, and how often one person may plan.
// Run: npx tsx --test src/server/services/subeditPlan.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { subEdit } from '@/server/subedit'
import { shotAt, tapAt } from '@/server/subedit/shots'
import { DEFAULT_OPTIONS, type Cast } from '@/server/subedit/types'
import { CANVAS_AR, cleanOptions, cutawayAt, mayPlan, planClip, shotsFor, summaryOf, toParts } from './subeditPlan'

// Raj's recorded test reading (0–40 s of a two-person conversation, 5 people found)
const cast = JSON.parse(readFileSync(join(process.cwd(), 'src/server/subedit/__tests__/scene-cast.json'), 'utf8')) as Cast
const RANGE: [number, number] = [0, 40000]

test('the plan is Raj’s planner’s, turned into parts', () => {
  for (const options of [DEFAULT_OPTIONS, { ...DEFAULT_OPTIONS, style: 'film' as const }, { ...DEFAULT_OPTIONS, follow: 'people' as const }]) {
    const direct = subEdit(cast, options, CANVAS_AR)
    const out = planClip(cast, options, RANGE)
    assert.deepEqual(out.parts, toParts(direct.sections, cast, RANGE[0], RANGE[1]))
    assert.deepEqual(out.report, direct.report)
  }
})

test('its shots are the ones the planner finds at each moment', () => {
  const opts = { ...DEFAULT_OPTIONS, exclude: [cast.people[0].id] }
  const shots = shotsFor(cast, opts)
  assert.ok(shots.length > 1)
  for (let t = 0; t <= 40000; t += 250) {
    const want = shotAt(cast, t, opts)!
    const got = [...shots].reverse().find(s => s.startMs <= t) ?? shots[0]
    assert.deepEqual(got, want, `at ${t} ms`)
  }
})

test('a click on someone is the planner’s cutaway to them', () => {
  const t = 12000
  const here = shotAt(cast, t, DEFAULT_OPTIONS)!
  for (const p of here.people) assert.deepEqual(cutawayAt(cast, DEFAULT_OPTIONS, t, p), tapAt(cast, here, p, t, DEFAULT_OPTIONS))
  assert.equal(cutawayAt(cast, DEFAULT_OPTIONS, t, 999), null)
})

test('the page sees who is in the reading, never its frames', () => {
  const s = summaryOf(cast)
  assert.equal(s.startMs, cast.startMs)
  assert.equal(s.endMs, cast.endMs)
  assert.equal(s.people.length, cast.people.length)
  const json = JSON.stringify(s)
  assert.ok(!json.includes('"frames"') && !json.includes('"voices"'), 'no frames, no voices')
  assert.ok(json.length < 4000, `small (${json.length} bytes)`)
})

test('the choices a page sends are checked', () => {
  assert.deepEqual(cleanOptions({}), { ...DEFAULT_OPTIONS })
  const full = {
    follow: 'people', exclude: [1], merge: [[2, 1]], only: 3, include: [4], style: 'podcast',
    shots: { '12000': 1, '15000': 'wide' }, cutaways: [{ atMs: 5000, p: 1, x: 0.5, y: 0.4 }], cutawayMs: 1600, autoCutaways: false, skipCutaways: [9000],
  }
  assert.deepEqual(cleanOptions(full), full)
  for (const bad of [null, [], 'x', { follow: 'nobody' }, { style: 'cartoon' }, { exclude: 'a' }, { exclude: [-1] }, { merge: [[1]] },
    { shots: { abc: 1 } }, { shots: { '1': 'tall' } }, { cutaways: [{ atMs: 1, p: 1, x: 9, y: 0 }] }, { cutawayMs: 5 }, { autoCutaways: 'yes' },
    { exclude: Array.from({ length: 201 }, (_, i) => i) }, { only: 'A' }]) {
    assert.equal(cleanOptions(bad), null, JSON.stringify(bad)?.slice(0, 60))
  }
  // (anything else is dropped, not passed on)
  assert.deepEqual(cleanOptions({ follow: 'talking', planner: 'mine' }), { ...DEFAULT_OPTIONS })
})

test('one person may plan often, but not without end', () => {
  const now = 1_000_000
  let n = 0
  while (mayPlan('u1', 1, now)) n++
  assert.equal(n, 120)
  assert.equal(mayPlan('u2', 1, now), true, 'someone else is not held up')
  assert.equal(mayPlan('u1', 1, now + 31_000), true, 'and a little later it is fine again')
})
