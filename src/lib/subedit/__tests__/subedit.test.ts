// Copy of mobileR src/editor/subedit/__tests__/subedit.test.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
/// <reference types="node" />
/**
 * Sub-edit planner tests. Run: npm run test:subedit
 *
 * scene-cast.json is the iPhone scene reader's output (SceneReader.swift, run on the Mac by
 * tools/subedit) for a 40 s test video with a known script: one person moving a lot (0–6 s), a cut
 * to two people (6 s), a third walking in (12 s), a cut to a wide shot of four (18 s), a cut to one
 * person (24 s), a second coming in (28 s), the first hidden for 0.6 s (31 s), and a cut to one
 * person beside a poster of a face (34 s).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import type { ClipDoc } from '../phoneDoc'
import { clearViews, simplify, toReframe } from '../apply'
import { check } from '../check'
import { inside } from '../frame'
import { shotAt, subEdit } from '../index'
import { plan } from '../plan'
import { readPeople } from '../presence'
import { DEFAULT_OPTIONS, type Cast, type CastFrame, type SubEditOptions } from '../types'

const scene: Cast = JSON.parse(readFileSync(new URL('./scene-cast.json', import.meta.url), 'utf8'))
const PORTRAIT = 9 / 16
const opts = (o: Partial<SubEditOptions> = {}): SubEditOptions => ({ ...DEFAULT_OPTIONS, ...o })
const at = (r: ReturnType<typeof subEdit>, sec: number) => r.sections.find((s) => s.startMs <= sec * 1000 && s.endMs > sec * 1000)!

test('the scene reader found the four people and the poster, and the cuts', () => {
  assert.deepEqual(scene.cuts, [6000, 18000, 24000, 34000])
  assert.equal(scene.people.filter((p) => p.alive).length, 4)
  assert.equal(scene.people.filter((p) => !p.alive).length, 1)
})

test('the scene: the layout follows how many people are in the shot', () => {
  const r = subEdit(scene, opts(), PORTRAIT)
  const want: [number, string, number][] = [[3, 'vertical', 1], [9, 'split', 2], [15, 'trio', 3], [21, 'trio', 3], [26, 'vertical', 1], [32, 'split', 2], [37, 'vertical', 1]]
  for (const [sec, layout, count] of want) {
    const s = at(r, sec)
    assert.equal(s.layout, layout, `at ${sec} s`)
    assert.equal(s.people.length, count, `people at ${sec} s`)
  }
  assert.deepEqual(r.report.left, {}, 'nothing left for the checker')
})

test('the scene: layouts change only at cuts or when someone really comes or goes', () => {
  const r = subEdit(scene, opts(), PORTRAIT)
  const changes = r.sections.slice(1).map((s) => s.startMs)
  for (const t of changes) {
    const cut = scene.cuts.some((c) => Math.abs(c - t) < 100)
    const entry = (t > 12000 && t < 13500) || (t > 28000 && t < 29500)
    assert.ok(cut || entry, `a change at ${t} ms`)
  }
  // Hiding a person for 0.6 s at 31 s changes nothing
  assert.equal(at(r, 31.3).layout, 'split')
  assert.equal(at(r, 31.3).startMs, at(r, 30).startMs)
})

test('the scene: the same person keeps the same id across camera cuts', () => {
  const r = subEdit(scene, opts(), PORTRAIT)
  const first = at(r, 3).people[0]
  assert.ok(at(r, 9).people.includes(first))
  assert.ok(at(r, 21).around.includes(first))
  assert.equal(at(r, 26).people[0], first)
})

test('the scene: every face is inside its box at every frame', () => {
  const r = subEdit(scene, opts(), PORTRAIT)
  const people = readPeople(scene, opts())
  for (const s of r.sections) {
    for (const slot of s.slots) {
      for (let k = 0; k <= s.to - s.from; k++) {
        const crop = slot.path[k]
        assert.ok(crop.x >= -1e-6 && crop.y >= -1e-6 && crop.x + crop.w <= 1 + 1e-6 && crop.y + crop.h <= 1 + 1e-6, 'crop inside the picture')
        const ids = slot.person != null ? [slot.person] : s.people
        for (const id of ids) {
          if (!people.present.get(id)![s.from + k]) continue
          const raw = people.boxes.get(id)![s.from + k]
          if (!raw) continue
          // Only the part of a face inside the picture can be shown (someone walking in from the edge)
          const x = Math.max(0, raw.x), y = Math.max(0, raw.y)
          const face = { x, y, w: Math.min(1, raw.x + raw.w) - x, h: Math.min(1, raw.y + raw.h) - y }
          assert.ok(inside(face, crop, 1e-4), `person ${id} at ${scene.frames[s.from + k].t} ms`)
        }
      }
    }
  }
})

test('the scene: with nobody talking, left to right in the picture → top to bottom, and no one twice', () => {
  const r = subEdit(scene, opts(), PORTRAIT)
  const people = readPeople(scene, opts())
  for (const s of r.sections.filter((x) => x.layout === 'split' || x.layout === 'trio')) {
    const xs = s.slots.map((slot) => people.boxes.get(slot.person!)![Math.round((s.from + s.to) / 2)]!.x)
    assert.deepEqual([...xs].sort((a, b) => a - b), xs)
    assert.equal(new Set(s.slots.map((x) => x.person)).size, s.slots.length, 'no one twice')
  }
})

test('the scene: a still picture of a face is left out, and can be brought back', () => {
  const poster = scene.people.find((p) => !p.alive)!.id
  assert.equal(at(subEdit(scene, opts(), PORTRAIT), 37).layout, 'vertical')
  // Merged into a real person, it counts again (the user said it's someone)
  const people = readPeople(scene, opts({ merge: [[poster, 1]] }))
  assert.ok(people.ids.includes(1))
})

test('the scene: leaving someone out, and "only this person"', () => {
  const r = subEdit(scene, opts({ exclude: [2] }), PORTRAIT)
  assert.equal(at(r, 15).layout, 'split')
  const only = subEdit(scene, opts({ only: 0 }), PORTRAIT)
  for (const sec of [3, 9, 15, 26, 32]) assert.equal(at(only, sec).layout, 'vertical', `only, at ${sec} s`)
})

test('the scene: a landscape clip puts boxes side by side', () => {
  const r = subEdit(scene, opts(), 16 / 9)
  const split = at(r, 9)
  assert.equal(split.slots[0].rect.h, 1)
  assert.equal(split.slots[0].rect.w, 0.5)
})

test('the scene: planning is quick', () => {
  const r = subEdit(scene, opts(), PORTRAIT)
  assert.ok(r.ms < 500, `${r.ms} ms`)
})

test('the same scene read in the iOS Simulator (its slower, noisier Vision, 6 frames a second) plans the same', () => {
  // scene-cast-sim.json: the reader run inside the simulator, where Vision's models run on the processor
  // and read faces differently (closer likeness, noisy face points): the reader calibrates to the clip
  const sim: Cast = JSON.parse(readFileSync(new URL('./scene-cast-sim.json', import.meta.url), 'utf8'))
  assert.equal(sim.fps, 6)
  assert.deepEqual(sim.cuts, [6000, 18000, 24000, 34000])
  const r = subEdit(sim, opts(), PORTRAIT)
  const want: [number, string][] = [[3, 'vertical'], [9, 'split'], [15, 'trio'], [21, 'trio'], [26, 'vertical'], [32, 'split'], [37, 'vertical']]
  for (const [sec, layout] of want) assert.equal(at(r, sec).layout, layout, `at ${sec} s`)
  assert.deepEqual(r.report.left, {})
})

// ── Made-up casts for the hard cases ─────────────────────────────────────────

/** A cast of n frames at 12 fps; people: id → (frame) → box or null */
function makeCast(n: number, people: Record<number, (i: number) => { x: number; y?: number; w?: number; m?: number } | null>, opt: { cuts?: number[]; voice?: (i: number) => number } = {}): Cast {
  const frames: CastFrame[] = Array.from({ length: n }, (_, i) => ({
    t: Math.round((i * 1000) / 12),
    s: Object.entries(people).flatMap(([id, f]) => {
      const b = f(i)
      return b ? [{ p: Number(id), x: b.x, y: b.y ?? 0.3, w: b.w ?? 0.08, h: (b.w ?? 0.08) * 1.6, m: b.m ?? 0.1, k: 'f' as const }] : []
    }),
  }))
  return {
    version: 1, fps: 12, width: 1920, height: 1080, startMs: 0, endMs: Math.round((n * 1000) / 12), cuts: opt.cuts ?? [],
    voice: Array.from({ length: n }, (_, i) => opt.voice?.(i) ?? 0),
    people: Object.keys(people).map((id) => ({ id: Number(id), seenMs: 1000, alive: true, bestMs: 0, bestBox: [0, 0, 0, 0] })),
    frames, timings: {},
  }
}

test('missed faces (one frame in four, and a 0.7 s gap) never change the layout', () => {
  const c = makeCast(240, {
    0: (i) => ({ x: 0.25 }),
    1: (i) => (i % 4 === 0 || (i > 100 && i < 108) ? null : { x: 0.65 }),
  })
  const r = subEdit(c, opts(), PORTRAIT)
  assert.equal(r.sections.length, 1)
  assert.equal(r.sections[0].layout, 'split')
})

test('a passer-by for half a second is ignored', () => {
  const c = makeCast(240, { 0: () => ({ x: 0.3 }), 1: (i) => (i >= 120 && i < 126 ? { x: 0.7 } : null) })
  const r = subEdit(c, opts(), PORTRAIT)
  assert.equal(r.sections.length, 1)
  assert.equal(r.sections[0].layout, 'vertical')
})

test('a small face far behind is not in the shot', () => {
  const c = makeCast(120, { 0: () => ({ x: 0.4, w: 0.12 }), 1: () => ({ x: 0.8, w: 0.03 }) })
  assert.equal(subEdit(c, opts(), PORTRAIT).sections[0].layout, 'vertical')
})

test('two people shoulder to shoulder share the whole screen; too far apart for that, the wide view', () => {
  const c = makeCast(120, { 0: () => ({ x: 0.42, w: 0.1 }), 1: () => ({ x: 0.53, w: 0.1 }) })
  const r = subEdit(c, opts(), PORTRAIT)
  assert.equal(r.sections[0].layout, 'vertical')
  assert.equal(r.sections[0].slots[0].person, null)
  for (const q of r.sections[0].slots[0].path) assert.ok(q.x <= 0.42 && q.x + q.w >= 0.63, 'both inside')
  assert.deepEqual(r.report.left, {})
  const big = makeCast(120, { 0: () => ({ x: 0.28, w: 0.2 }), 1: () => ({ x: 0.5, w: 0.2 }) })
  assert.equal(subEdit(big, opts(), PORTRAIT).sections[0].layout, 'wide')
})

// ── Who's talking: the talker's box ──────────────────────────────────────────

/** People at `xs`, each with a talking score: who's talking at second t (null: nobody) */
function talkCast(seconds: number, xs: number[], who: (t: number) => number | null, o: { voices?: boolean; cuts?: number[]; w?: number; laugh?: (t: number) => number | null } = {}): Cast {
  const c = makeCast(seconds * 12, Object.fromEntries(xs.map((x, id) => [id, () => ({ x, w: o.w ?? 0.07 })])), { voice: () => 0.8, cuts: o.cuts })
  for (const f of c.frames) for (const s of f.s) s.s = who(f.t / 1000) === s.p || o.laugh?.(f.t / 1000) === s.p ? 2 : -1.2
  if (o.voices) {
    c.voiceStep = 400
    const n = Math.ceil((seconds * 1000) / 400) + 1
    c.voices = xs.map((_, p) => ({ p, like: Array.from({ length: n }, (_, k) => (who(k * 0.4) === p ? 0.7 : 0.05)) }))
  }
  return c
}

test('split: whoever is talking is on top, and the boxes swap when the other one answers', () => {
  const c = talkCast(16, [0.2, 0.7], (t) => (t < 4 ? 1 : t < 8 ? 0 : t < 12 ? 1 : 0))
  const r = subEdit(c, opts(), PORTRAIT)
  for (const [sec, top] of [[2, 1], [6, 0], [10, 1], [14, 0]]) {
    assert.equal(at(r, sec).layout, 'split', `at ${sec} s`)
    assert.equal(at(r, sec).slots[0].person, top, `on top at ${sec} s`)
    assert.equal(at(r, sec).slots[0].rect.y, 0)
  }
  assert.equal(r.sections.length, 4)
  // Each swap within half a second of the real change
  r.sections.slice(1).forEach((s, k) => assert.ok(Math.abs(s.startMs - (k + 1) * 4000) <= 500, `swap at ${s.startMs}`))
  assert.deepEqual(r.report.left, {})
})

test('trio: whoever is talking is in the middle; only they and the last talker change places', () => {
  const c = talkCast(15, [0.1, 0.42, 0.75], (t) => (t < 4 ? 0 : t < 8 ? 2 : t < 11.5 ? 1 : 0))
  const r = subEdit(c, opts(), PORTRAIT)
  const boxes = [2, 6, 10, 13].map((t) => at(r, t).slots.map((s) => s.person))
  assert.deepEqual(boxes.map((b) => b[1]), [0, 2, 1, 0])
  for (let i = 1; i < boxes.length; i++) assert.equal(boxes[i].filter((p, k) => p !== boxes[i - 1][k]).length, 2, 'two change places, one stays')
  assert.equal(at(r, 2).slots[1].rect.y, 1 / 3)
  assert.deepEqual(r.report.left, {})
})

test('a "yeah", a laugh or a half-second interruption never swaps the boxes', () => {
  const c = talkCast(7, [0.2, 0.7], (t) => ((t > 3 && t < 3.6) || (t > 5 && t < 5.9) ? 1 : 0))
  const r = subEdit(c, opts(), PORTRAIT)
  assert.equal(r.sections.length, 1)
  assert.equal(r.sections[0].slots[0].person, 0)
})

test('two mouths moving at once: the voice says whose words they are', () => {
  // Person 1 laughs all through what person 0 says
  const c = talkCast(7, [0.2, 0.7], () => 0, { voices: true, laugh: () => 1 })
  assert.equal(subEdit(c, opts(), PORTRAIT).sections[0].slots[0].person, 0)
  const d = talkCast(7, [0.2, 0.7], () => 1, { voices: true, laugh: () => 0 })
  assert.equal(subEdit(d, opts(), PORTRAIT).sections[0].slots[0].person, 1)
})

test('a voice from outside the picture: everyone stays, nobody is picked', () => {
  const c = talkCast(7, [0.2, 0.7], () => null, { voices: true, laugh: (t) => (t > 2 && t < 4 ? 1 : null) })
  c.voices!.push({ p: -1, like: c.voices![0].like.map(() => 0.8) })
  const r = subEdit(c, opts(), PORTRAIT)
  assert.equal(r.sections.length, 1)
  assert.equal(r.sections[0].layout, 'split')
  assert.equal(r.sections[0].talker, null)
})

test('talking on and on: the split for five seconds, then the whole screen until someone else speaks', () => {
  const c = talkCast(20, [0.2, 0.7], (t) => (t < 14 ? 1 : 0))
  const r = subEdit(c, opts(), PORTRAIT)
  assert.deepEqual(r.sections.map((s) => [s.layout, s.slots[0].person]), [['split', 1], ['vertical', 1], ['split', 0]])
  assert.equal(Math.round(r.sections[1].startMs / 100), 50)
  // "Everyone in the shot" keeps the split, with the same rule for who's on top
  const all = subEdit(c, opts({ follow: 'people' }), PORTRAIT)
  assert.deepEqual(all.sections.map((s) => [s.layout, s.slots[0].person]), [['split', 1], ['split', 0]])
})

test('four in the shot: the talker in the middle with the two beside them; tiny faces get the whole table', () => {
  const xs = [0.05, 0.3, 0.55, 0.8]
  const c = talkCast(12, xs, (t) => (t < 4 ? 1 : t < 8 ? 3 : 2))
  const r = subEdit(c, opts(), PORTRAIT)
  for (const [sec, mid] of [[2, 1], [6, 3], [10, 2]]) { assert.equal(at(r, sec).layout, 'trio'); assert.equal(at(r, sec).slots[1].person, mid, `middle at ${sec} s`) }
  const far = talkCast(6, xs, () => 1, { w: 0.03 })
  assert.equal(subEdit(far, opts(), PORTRAIT).sections[0].layout, 'wide')
  // Faces too small to be found at all, bodies counted
  const table = makeCast(72, {}); table.frames.forEach((f) => { f.n = 8 })
  assert.equal(subEdit(table, opts(), PORTRAIT).sections[0].layout, 'wide')
})

test('a short shot of a conversation still gets its split or trio', () => {
  const c = talkCast(12, [0.1, 0.42, 0.75], (t) => Math.floor(t / 2) % 3, { cuts: [2000, 4000, 6000, 8000, 10000] })
  const r = subEdit(c, opts(), PORTRAIT)
  assert.ok(r.sections.every((s) => s.layout === 'trio'))
  for (let k = 0; k < 6; k++) assert.equal(at(r, k * 2 + 1).slots[1].person, k % 3)
})

test('someone slightly out of focus who takes part never comes and goes', () => {
  const c = talkCast(24, [0.1, 0.42, 0.75], (t) => (t < 3 ? 0 : t < 6 ? 2 : t < 12 ? 1 : t < 17 ? 2 : 1))
  c.frames.forEach((f, i) => { for (const s of f.s) s.q = s.p === 0 ? (Math.floor(i / 9) % 2 ? 150 : 260) : 1000 })
  const r = subEdit(c, opts({ follow: 'people' }), PORTRAIT)
  assert.ok(r.sections.every((s) => s.layout === 'trio'))
})

test('a video call: one tile above another are boxes of their own, and a box stays in its tile', () => {
  const c = makeCast(60, { 0: () => ({ x: 0.16, y: 0.2, w: 0.13 }), 1: () => ({ x: 0.71, y: 0.6, w: 0.09 }), 2: () => ({ x: 0.72, y: 0.08, w: 0.08 }) }, { voice: () => 0.8 })
  for (const f of c.frames) for (const s of f.s) s.s = s.p === 1 ? 2 : -1
  const s = subEdit(c, opts(), PORTRAIT).sections[0]
  assert.equal(s.layout, 'trio')
  assert.equal(s.slots[1].person, 1)
  for (const q of s.slots[1].path) assert.ok(q.y > 0.5, 'not into the tile above')
})

test('readings without talking scores still tell who talks from the mouths', () => {
  const talk = (id: number) => (i: number) => ({ x: id ? 0.68 : 0.22, m: (i < 60 ? 0 : 1) === id ? 0.1 + 0.25 * Math.abs(Math.sin(i * 1.7)) : 0.1 })
  const r = subEdit(makeCast(120, { 0: talk(0), 1: talk(1) }, { voice: () => 0.8 }), opts(), PORTRAIT)
  assert.equal(at(r, 2.5).slots[0].person, 0)
  assert.equal(at(r, 8).slots[0].person, 1)
  // …and with nobody's mouth moving, everyone in the shot
  const quiet = subEdit(makeCast(216, { 0: () => ({ x: 0.22 }), 1: () => ({ x: 0.68 }) }, { voice: () => 0.8 }), opts(), PORTRAIT)
  assert.equal(quiet.sections.length, 1)
  assert.equal(quiet.sections[0].layout, 'split')
})

test('a cutaway to a crowd gets one subject, never a split of strangers', () => {
  const c = talkCast(12, [0.2, 0.7], (t) => (t < 5 ? 0 : 1), { cuts: [5000, 7000] })
  c.people.push(...[7, 8].map((id) => ({ id, seenMs: 2000, alive: true, bestMs: 0, bestBox: [0, 0, 0, 0] })))
  for (const f of c.frames) if (f.t >= 5000 && f.t < 7000) f.s = [7, 8].map((p) => ({ p, x: p === 7 ? 0.2 : 0.6, y: 0.3, w: 0.07, h: 0.11, k: 'f' as const, s: -0.5 }))
  const r = subEdit(c, opts(), PORTRAIT)
  assert.equal(at(r, 6).layout, 'vertical')
  assert.equal(at(r, 3).layout, 'split')
})

test('a person racing across the picture stays inside the crop, with no jerks', () => {
  const c = makeCast(144, { 0: (i) => ({ x: 0.1 + 0.75 * (0.5 - 0.5 * Math.cos((i / 144) * Math.PI * 2)), w: 0.07 }) })
  const r = subEdit(c, opts(), PORTRAIT)
  assert.equal(r.sections[0].layout, 'vertical')
  assert.deepEqual(r.report.left, {})
  const people = readPeople(c, opts())
  assert.equal(check(r.sections, people, c, opts()).problems.size, 0)
})

test('a shot with nobody in it gets a still centre crop', () => {
  const c = makeCast(60, {})
  const r = subEdit(c, opts(), PORTRAIT)
  assert.equal(r.sections.length, 1)
  assert.equal(r.sections[0].slots[0].person, null)
})

// ── Film and footage with bars ───────────────────────────────────────────────

test('black bars: no crop ever reaches into them', () => {
  // A widescreen film in a 16:9 video: the picture is the middle 72 % of the height
  const c = makeCast(240, { 0: (i) => ({ x: 0.2 + 0.5 * (i / 240), y: 0.3, w: 0.07 }), 1: (i) => (i > 120 ? { x: 0.75, y: 0.32, w: 0.07 } : null) })
  c.picture = [0, 0.14, 1, 0.72]
  const r = subEdit(c, opts(), PORTRAIT)
  for (const s of r.sections) for (const slot of s.slots) for (const crop of slot.path) {
    assert.ok(crop.y >= 0.14 - 1e-6 && crop.y + crop.h <= 0.86 + 1e-6, `crop ${crop.y.toFixed(3)}–${(crop.y + crop.h).toFixed(3)} inside the picture`)
  }
  assert.deepEqual(r.report.left, {})
})

test('a film cut from shot to shot: one person per shot (the speaker, else the main subject), a split when two talk', () => {
  // 2-second shots, two people in each, never framed the same way twice; somebody talks in every fourth
  const cuts = Array.from({ length: 11 }, (_, k) => Math.round(((k + 1) * 24 * 1000) / 12))
  const c = makeCast(288, {
    0: (i) => ({ x: 0.12 + 0.1 * (Math.floor(i / 24) % 4), w: 0.1 }),
    1: (i) => ({ x: 0.62 + 0.12 * Math.floor(Math.floor(i / 24) / 4), w: 0.06 }),
  }, { cuts, voice: () => 0.8 })
  c.frames.forEach((f, i) => {
    const shot = Math.floor(i / 24), k = i % 24
    for (const s of f.s) s.s = shot % 4 === 1 ? (s.p === 1 ? 2 : -1) : -1
    // …and in the seventh they talk to each other
    if (shot === 6) for (const s of f.s) s.s = (k < 12 ? 0 : 1) === s.p ? 2.5 : -1.5
  })
  const r = subEdit(c, opts(), PORTRAIT)
  assert.deepEqual(at(r, 3).people, [1])
  assert.deepEqual(at(r, 1).people, [0])
  assert.ok(r.sections.filter((s) => s.startMs < 12000 || s.startMs >= 14000).every((s) => s.layout === 'vertical' && s.single))
  assert.equal(at(r, 12.5).layout, 'split')
  // "Podcast" makes it a conversation
  assert.equal(at(subEdit(c, opts({ style: 'podcast' }), PORTRAIT), 1).layout, 'split')
})

test('a blurred face in the background is not in the shot', () => {
  const c = makeCast(120, { 0: () => ({ x: 0.3, w: 0.1 }), 1: () => ({ x: 0.7, w: 0.09 }) })
  for (const f of c.frames) for (const s of f.s) s.q = s.p === 0 ? 900 : 60  // person 1 out of focus
  assert.equal(subEdit(c, opts(), PORTRAIT).sections[0].layout, 'vertical')
  for (const f of c.frames) for (const s of f.s) s.q = 900  // both sharp: both count
  assert.equal(subEdit(c, opts(), PORTRAIT).sections[0].layout, 'split')
})

test('a face the eye doesn\'t go to, smaller than the main one, is not in the shot', () => {
  const c = makeCast(120, { 0: () => ({ x: 0.3, w: 0.12 }), 1: () => ({ x: 0.75, w: 0.07 }) })
  for (const f of c.frames) for (const s of f.s) s.a = s.p === 0 ? 0.8 : 0.05
  assert.equal(subEdit(c, opts(), PORTRAIT).sections[0].layout, 'vertical')
})

test('a layout changes on the cut\'s own frame, not on the next reading after it', () => {
  // Readings every 83 ms; the camera cuts at 2,530 ms (between readings at 2,500 and 2,583)
  const c = makeCast(60, { 0: (i) => (i * 83 < 2530 ? { x: 0.3 } : null), 1: (i) => (i * 83 >= 2530 ? { x: 0.7 } : null) }, { cuts: [2530] })
  c.frames.forEach((f, i) => { f.t = i * 83 })
  const r = subEdit(c, opts({ style: 'podcast', follow: 'people' }), PORTRAIT)
  assert.equal(r.sections.length, 2)
  assert.equal(r.sections[0].endMs, 2530)
  assert.equal(r.sections[1].startMs, 2530)
})

test('mouth movement from the reader\'s dense readings counts as talking', () => {
  // Person 1's movement comes only as the reader's per-second measure (v), not frame to frame
  const c = makeCast(120, { 0: () => ({ x: 0.25, m: 0.1 }), 1: () => ({ x: 0.7, m: 0.1 }) }, { voice: () => 0.8 })
  for (const f of c.frames) for (const s of f.s) s.v = s.p === 1 ? 3 : 0
  const r = subEdit(c, opts({ style: 'film' }), PORTRAIT)
  assert.deepEqual(r.sections[0].people, [1])
})

// ── Writing it into the clip ────────────────────────────────────────────────

function docFor(parts: { start: number; end: number; speed?: number }[]): ClipDoc {
  return {
    v: 1, shape: '9:16', source: { videoId: 'v', width: 1920, height: 1080, durationMs: 40000 },
    parts: parts.map((p, i) => ({ id: `p${i}`, srcStartMs: p.start, srcEndMs: p.end, speed: p.speed ?? 1, keepPitch: true, volume: 1, muted: false, reverse: false, crop: null, keyframes: [], rotate: 0, flip: false, freezeMs: 0 })),
    transitions: { p0: { kind: 'fade', durationMs: 300 } },
    frame: { layout: 'none', blur: 60, title: '', band: '#000' }, texts: [], captions: { on: false, script: 'roman', style: { template: 't', wordsPerLine: 2, position: 'bottom', color: '#fff', highlight: '#ff0', uppercase: true }, lines: [] },
    music: [], media: [], templates: [], filter: { preset: 'original', strength: 80, adjust: { brightness: 0, contrast: 0, saturation: 0, warmth: 0, highlights: 0, shadows: 0, vignette: 0, grain: 0, sharpen: 0, fade: 0 } },
    originalVolume: 1, brandKitId: null, subjects: { people: [], trackedAt: null },
  }
}

test('Sub-edit sits on its own layer: the clip\'s parts are never cut', () => {
  const doc = docFor([{ start: 0, end: 20000 }, { start: 20000, end: 40000, speed: 2 }])
  const before = JSON.stringify(doc.parts)
  const r = subEdit(scene, opts(), PORTRAIT)
  doc.reframe = toReframe(r.sections, scene)
  assert.equal(JSON.stringify(doc.parts), before, 'parts untouched')
  // The layer covers the video from start to end, section after section, keyed in source time
  const secs = doc.reframe.sections
  assert.equal(secs[0].srcStartMs, 0)
  assert.ok(Math.abs(secs[secs.length - 1].srcEndMs - 40000) < 100)
  for (let i = 1; i < secs.length; i++) assert.ok(Math.abs(secs[i].srcStartMs - secs[i - 1].srcEndMs) < 1)
  for (const s of secs) for (const slot of s.view.slots) {
    assert.ok(slot.keys[0].tMs >= s.srcStartMs - 1 && slot.keys[slot.keys.length - 1].tMs <= s.srcEndMs + 100, 'keys inside their section, in source ms')
  }
})

test('a clip the first Sub-edit cut into pieces is joined back', () => {
  const doc = docFor([{ start: 0, end: 40000 }])
  const view = { layout: 'vertical' as const, fill: 'black' as const, slots: [] }
  doc.parts = [0, 10000, 20000, 30000].map((t, i) => ({ ...doc.parts[0], id: `x${i}`, srcStartMs: t, srcEndMs: t + 10000, view }))
  doc.transitions = { x3: { kind: 'fade', durationMs: 300 } }
  assert.equal(clearViews(doc), true)
  assert.equal(doc.parts.length, 1)
  assert.equal(doc.parts[0].srcEndMs, 40000)
  assert.ok(!doc.parts[0].view)
  assert.equal(clearViews(doc), false, 'nothing to do the second time')
})

test('fewer keyframes, same motion', () => {
  const keys = Array.from({ length: 100 }, (_, i) => ({ tMs: i * 83, x: 0.3 + 0.1 * Math.sin(i / 10), y: 0.1, w: 0.3, h: 0.6 }))
  const s = simplify(keys, 0.0015)
  assert.ok(s.length < keys.length / 2)
  for (const k of keys) {
    const j = s.findIndex((q) => q.tMs >= k.tMs)
    if (j <= 0) continue
    const a = s[j - 1], b = s[j]
    const f = (k.tMs - a.tMs) / (b.tMs - a.tMs)
    assert.ok(Math.abs(a.x + (b.x - a.x) * f - k.x) <= 0.0015 + 1e-9)
  }
})

test('plan stays the same when run twice (no randomness)', () => {
  const a = plan(scene, opts(), PORTRAIT).sections.map((s) => [s.startMs, s.layout])
  const b = plan(scene, opts(), PORTRAIT).sections.map((s) => [s.startMs, s.layout])
  assert.deepEqual(a, b)
})

// ── Shots chosen by hand ──────────────────────────────────────────────────────

test('a shot chosen by hand follows who was chosen (or is the whole picture); the other shots stay as planned', () => {
  // Two shots of the same two people (cut at 5 s): film style picks the big face (0) in both
  const c = makeCast(120, { 0: () => ({ x: 0.2, w: 0.12 }), 1: () => ({ x: 0.75, w: 0.09 }) }, { cuts: [5000] })
  const auto = subEdit(c, opts({ style: 'film' }), PORTRAIT)
  assert.equal(at(auto, 2).slots[0].person, 0)
  assert.equal(at(auto, 7).slots[0].person, 0)

  const here = shotAt(c, 7000, opts())!
  assert.equal(here.key, '5000')
  assert.deepEqual(here.people, [0, 1], 'both, left to right')

  const mine = subEdit(c, opts({ style: 'film', shots: { [here.key]: 1 } }), PORTRAIT)
  assert.equal(at(mine, 2).slots[0].person, 0, 'the first shot is untouched')
  const s = at(mine, 7)
  assert.equal(s.slots[0].person, 1)
  assert.ok(s.chosen)
  for (const q of s.slots[0].path) assert.ok(q.x <= 0.75 && q.x + q.w >= 0.84, 'the chosen face is inside')

  const wide = at(subEdit(c, opts({ style: 'film', shots: { [here.key]: 'wide' } }), PORTRAIT), 7)
  assert.equal(wide.layout, 'wide')
  assert.equal(wide.slots[0].path[0].w, 1, 'the whole picture')
})
