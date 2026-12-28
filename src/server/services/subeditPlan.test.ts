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
import { gzipSync } from 'node:zlib'
import { CANVAS_AR, asCast, cleanOptions, cutawayAt, mayPlan, planClip, planKeyOk, planParts, readWorkerBody, shotsFor, summaryOf, toParts } from './subeditPlan'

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

// ── The parts (moved from the worker's subedit_clip.test.ts with its toClip: the worker gets its parts from here) ──

const SLOTS: Record<string, number> = { vertical: 1, split: 2, trio: 3, frame_blur_fill: 1 }
const planned = (style: 'auto' | 'film' | 'podcast', extra = {}) => subEdit(cast, { ...DEFAULT_OPTIONS, style, ...extra }, CANVAS_AR).sections
/** The crop a thinned slot shows at clip ms t (linear between keys, held before the first and after the last) */
function at(kfs: { t_ms: number; x: number; y: number; w: number; h: number }[], t: number) {
  if (t <= kfs[0].t_ms) return kfs[0]
  for (let i = 1; i < kfs.length; i++) {
    const a = kfs[i - 1], b = kfs[i]
    if (t <= b.t_ms) {
      const f = (t - a.t_ms) / Math.max(1, b.t_ms - a.t_ms)
      return { t_ms: t, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, w: a.w + (b.w - a.w) * f, h: a.h + (b.h - a.h) * f }
    }
  }
  return kfs[kfs.length - 1]
}

for (const style of ['auto', 'film', 'podcast'] as const) {
  test(`${style}: the parts cover the clip end to end, each with its layout's slots, every crop inside the picture`, () => {
    const parts = toParts(planned(style), cast, cast.startMs, cast.endMs)
    assert.ok(parts.length > 0)
    assert.equal(parts[0].start_ms, 0)
    assert.equal(parts[parts.length - 1].end_ms, Math.round(cast.endMs - cast.startMs))
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      if (i > 0) assert.equal(p.start_ms, parts[i - 1].end_ms, 'no gap or overlap')
      assert.ok(p.end_ms > p.start_ms)
      assert.equal(p.slotKfs.length, SLOTS[p.layout], `${p.layout} has ${SLOTS[p.layout]} slots`)
      assert.equal(p.subedit.slots.length, p.slotKfs.length)
      for (const kfs of p.slotKfs) {
        assert.ok(kfs.length >= 1)
        for (let k = 0; k < kfs.length; k++) {
          const v = kfs[k]
          if (k > 0) assert.ok(v.t_ms >= kfs[k - 1].t_ms, 'keys in time order')
          assert.ok(v.w > 0 && v.h > 0 && v.x >= -1e-4 && v.y >= -1e-4 && v.x + v.w <= 1 + 1e-4 && v.y + v.h <= 1 + 1e-4, 'inside the picture')
        }
      }
    }
  })

  test(`${style}: the thinned crops stay within 0.0015 of the planned path at every frame`, () => {
    const sections = planned(style)
    const parts = toParts(sections, cast, cast.startMs, cast.endMs)
    for (const s of sections) {
      const p = parts.find(q => q.subedit.srcStartMs === Math.round(s.startMs))
      if (!p) continue        // (a sliver joined to the part before)
      const order = s.slots.map((slot, k) => ({ slot, k })).sort((a, b) => a.slot.rect.y - b.slot.rect.y || a.slot.rect.x - b.slot.rect.x || a.k - b.k)
      order.forEach(({ slot }, i) => slot.path.forEach((b, k) => {
        const t = Math.round(cast.frames[s.from + k].t - cast.startMs)
        const v = at(p.slotKfs[i], t)
        for (const key of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(v[key] - b[key]) <= 0.0015 + 1e-4, `${key} off by ${Math.abs(v[key] - b[key])}`)
      }))
    }
  })
}

test('a split puts the talker on top (Raj: the talker in the main box)', () => {
  const splits = toParts(planned('podcast'), cast, cast.startMs, cast.endMs).filter(p => p.layout === 'split' && p.subedit.talker != null)
  for (const p of splits) assert.equal(p.subedit.slots[0], p.subedit.talker)
})

test('a clip later in the video: parts in clip time from 0, nothing before the clip or after it', () => {
  const from = cast.startMs + 5000, to = cast.endMs - 5000
  const parts = toParts(planned('auto').filter(s => s.endMs > from && s.startMs < to), cast, from, to)
  assert.equal(parts[0].start_ms, 0)
  assert.equal(parts[parts.length - 1].end_ms, to - from)
  for (const p of parts) for (const kfs of p.slotKfs) for (const v of kfs) assert.ok(v.t_ms >= 0 && v.t_ms <= to - from)
})

test('a cutaway the person placed comes through marked, so it can be listed and taken out', () => {
  const someone = cast.people.find(p => p.alive)!
  const sec = planned('podcast').find(s => s.around.includes(someone.id) && s.endMs - s.startMs > 3000)
  if (!sec) return         // (no long shot with them in it: nothing to place a cutaway in)
  const f = cast.frames[Math.floor((sec.from + sec.to) / 2)]
  const face = f.s.find(q => q.p === someone.id)
  if (!face) return
  const parts = toParts(planned('podcast', { cutaways: [{ atMs: f.t, p: someone.id, x: face.x + face.w / 2, y: face.y + face.h / 2 }] }), cast, cast.startMs, cast.endMs)
  assert.ok(parts.some(p => p.subedit.cutaway && !p.subedit.cutaway.auto), 'a placed cutaway part')
})

// ── The worker's requests ──

test('only the worker’s own key opens the worker’s planner', () => {
  const key = 'k'.repeat(40)
  assert.equal(planKeyOk(`Bearer ${key}`, key), true)
  assert.equal(planKeyOk(`Bearer ${key}x`, key), false)
  assert.equal(planKeyOk(key, key), false, 'not a Bearer header')
  assert.equal(planKeyOk(null, key), false)
  assert.equal(planKeyOk(`Bearer ${key}`, undefined), false, 'no key set on the server: nobody gets in')
  assert.equal(planKeyOk('Bearer short', 'short'), false, 'a key too short to be safe is never accepted')
})

test('a worker’s reading arrives gzipped or plain, and is planned as here', () => {
  const body = { cast, options: DEFAULT_OPTIONS, range: RANGE }
  const plain = Buffer.from(JSON.stringify(body))
  assert.deepEqual(readWorkerBody(plain, null), JSON.parse(plain.toString()))
  assert.deepEqual(readWorkerBody(gzipSync(plain), 'gzip'), JSON.parse(plain.toString()))
  assert.equal(readWorkerBody(Buffer.from('not json'), null), null)
  assert.equal(readWorkerBody(Buffer.from('not gzip'), 'gzip'), null)
  const got = asCast((readWorkerBody(gzipSync(plain), 'gzip') as typeof body).cast)!
  assert.deepEqual(planParts(got, DEFAULT_OPTIONS, RANGE), { parts: planClip(cast, DEFAULT_OPTIONS, RANGE).parts, report: planClip(cast, DEFAULT_OPTIONS, RANGE).report })
  assert.equal(asCast({ frames: [] }), null, 'not a reading')
})
