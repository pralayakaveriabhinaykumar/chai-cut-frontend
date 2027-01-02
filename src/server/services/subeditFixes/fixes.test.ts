// The fixes around Raj's planner (index.ts): off, the plan is his unchanged; on, each mends the mistake it is for.
// Run: npx tsx --test src/server/services/subeditFixes/fixes.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { subEdit } from '@/server/subedit'
import { DEFAULT_OPTIONS, type Cast, type CastFrame, type CastSighting, type PlanSection } from '@/server/subedit/types'
import { CANVAS_AR, planClip, planParts, toParts } from '../subeditPlan'
import { ontoBodies } from './bodies'
import { shotsToShowWhole } from './graphics'
import { FIXES, fixesOn, planFixed } from './index'
import { titleShots } from './titles'
import { notPeople, withoutNotPeople } from './people'

const recorded = JSON.parse(readFileSync(join(process.cwd(), 'src/server/subedit/__tests__/scene-cast.json'), 'utf8')) as Cast
const ALL = new Set(FIXES)

const face = (p: number, x: number, more: Partial<CastSighting> = {}): CastSighting => ({ p, x, y: 0.2, w: 0.12, h: 0.22, k: 'f', a: 0.5, s: 1, q: 900, ...more })
/** A clip of `seconds` at 12 frames a second; `frame` says what is in each */
function clip(seconds: number, frame: (t: number) => Partial<CastFrame>, cuts: number[] = []): Cast {
  const frames = Array.from({ length: seconds * 12 }, (_, i) => ({ t: (i * 1000) / 12, s: [], ...frame((i * 1000) / 12) })) as CastFrame[]
  const ids = [...new Set(frames.flatMap(f => f.s.map(s => s.p)))]
  return { version: 2, fps: 12, width: 1920, height: 1080, startMs: 0, endMs: seconds * 1000, cuts, voice: [], frames, timings: {},
    people: ids.map(id => ({ id, seenMs: 5000, alive: true, bestMs: 0, bestBox: [0, 0, 0.1, 0.1] })) }
}
/** Shoulders under a face */
const under = (f: CastSighting) => [f.x + f.w / 2, f.y + f.h * 1.4, f.w * 2.2, 1, -9, -9, -9, -9]

test('not set: the plan is the planner’s own', () => {
  assert.equal(fixesOn(undefined).size, 0)
  assert.equal(fixesOn('').size, 0)
  assert.equal(fixesOn('on').size, 0)
  assert.deepEqual([...fixesOn(' graphics, people ,nonsense')], ['people', 'graphics'])
  const before = process.env.SUBEDIT_FIXES
  delete process.env.SUBEDIT_FIXES
  try {
    const own = subEdit(recorded, DEFAULT_OPTIONS, CANVAS_AR)
    assert.deepEqual(planParts(recorded, DEFAULT_OPTIONS, [0, 40000]), { parts: toParts(own.sections, recorded, 0, 40000), report: own.report })
  } finally { if (before !== undefined) process.env.SUBEDIT_FIXES = before }
})

test('a conversation with nothing wrong is planned the same with every fix on', () => {
  const own = subEdit(recorded, DEFAULT_OPTIONS, CANVAS_AR)
  assert.deepEqual(planFixed(recorded, DEFAULT_OPTIONS, CANVAS_AR, ALL).sections, own.sections)
})

test('a hand taken for a face doesn’t get half the screen', () => {
  const me = face(0, 0.45), hand = face(2, 0.4, { y: 0.62, w: 0.08, h: 0.14, a: 0.12, s: -1.5 })
  const cast = clip(6, t => ({ s: [me, hand], hp: t % 250 < 84 ? [under(me)] : null }))
  assert.deepEqual(notPeople(cast), [2])
  assert.ok(subEdit(cast, DEFAULT_OPTIONS, CANVAS_AR).sections.some(s => s.people.includes(2)), 'the planner alone shows it')
  const { sections } = planFixed(cast, DEFAULT_OPTIONS, CANVAS_AR, new Set(['people']))
  assert.ok(sections.every(s => s.layout === 'vertical' && s.people.join() === '0'))
})

test('a real person is kept: looked at, or with shoulders, or talking, or in a crowd', () => {
  const me = face(0, 0.15)
  const kept = (other: CastSighting, hp: number[][], more: CastSighting[] = []) =>
    assert.deepEqual(notPeople(clip(6, () => ({ s: [me, other, ...more], hp: [under(me), ...hp] }))), [])
  kept(face(1, 0.7, { a: 0.4, s: -1 }), [])
  kept(face(1, 0.7, { a: 0.05, s: -1 }), [under(face(1, 0.7))])
  kept(face(1, 0.7, { a: 0.05, s: 0.8 }), [])
  kept(face(1, 0.7, { a: 0.05, s: -1 }), [], [3, 4, 5].map(p => face(p, 0.1 * p, { a: 0.4 })))
  // nobody surely real beside them: not judged
  assert.deepEqual(notPeople(clip(6, () => ({ s: [face(1, 0.7, { a: 0.05, s: -1 })], hp: [[0.1, 0.5, 0.1, 1, -9, -9, -9, -9]] }))), [])
  // never measured: not judged
  assert.deepEqual(notPeople(clip(6, () => ({ s: [me, face(1, 0.7, { a: null, s: -1 })], hp: [under(me)] }))), [])
})

test('someone the person chose is never left out', () => {
  const me = face(0, 0.45), hand = face(2, 0.4, { a: 0.1, s: -1 })
  const cast = clip(4, () => ({ s: [me, hand], hp: [under(me)] }))
  for (const mine of [{ include: [2] }, { only: 2 }, { shots: { '0': 2 } }]) {
    const opts = { ...DEFAULT_OPTIONS, ...mine }
    assert.equal(withoutNotPeople(cast, opts), opts)
  }
})

/** Someone talking, then two seconds of a slide with these lines of text, then them again */
const slide = (tx: number[][], ts: string[]) => clip(8, t => (t >= 3000 && t < 5000 ? { tx, ts, ac: [0.5, 0.5, 0.1] } : { s: [face(0, 0.45)] }), [3000, 5000])

test('a slide whose words the crop would cut is shown whole, and not marked as the person’s choice', () => {
  const cast = slide([[0.2, 0.3, 0.55, 0.1, 0.99]], ['Quarterly results'])
  const own = subEdit(cast, { ...DEFAULT_OPTIONS, style: 'podcast' }, CANVAS_AR).sections.find(s => s.startMs === 3000)!
  assert.equal(own.layout, 'vertical')
  const { sections } = planFixed(cast, { ...DEFAULT_OPTIONS, style: 'podcast' }, CANVAS_AR, new Set(['graphics']))
  const part = sections.find(s => s.startMs === 3000)!
  assert.equal(part.layout, 'wide')
  assert.equal(part.chosen, undefined)
  assert.equal(part.whole, 'title')
  assert.ok(sections.filter(s => s.startMs !== 3000).every(s => s.layout === 'vertical'))
})

test('words that fit the crop, or none, keep the crop; so does a shot the person chose', () => {
  for (const cast of [slide([[0.44, 0.3, 0.12, 0.1, 0.99]], ['Results']), slide([], [])]) {
    assert.deepEqual(shotsToShowWhole(cast, subEdit(cast, { ...DEFAULT_OPTIONS, style: 'podcast' }, CANVAS_AR).sections), [])
  }
  const cast = slide([[0.2, 0.3, 0.55, 0.1, 0.99]], ['Quarterly results'])
  const opts = { ...DEFAULT_OPTIONS, style: 'podcast' as const, shots: { '3000': 0 } }
  assert.deepEqual(planFixed(cast, opts, CANVAS_AR, new Set(['graphics'])).sections, subEdit(cast, opts, CANVAS_AR).sections)
})

// (as our reader read a film's tilted card on QA, 2 Jan 2027: too tall for the planner's line of text)
const CARD = [[0.42, 0.36, 0.14, 0.13, 0.86], [0.35, 0.42, 0.31, 0.205, 0.96]], SAYS = ['ONCE AGAIN', 'BIGGEST FUN RIDE']
test('a title is shown whole in every style, tilted or filling the picture, without any fix set', () => {
  const none = new Set<never>()
  for (const style of ['film', 'podcast', 'auto'] as const) {
    for (const [tx, ts] of [[CARD, SAYS], [[[0.15, 0.3, 0.7, 0.4, 0.97]], ['KALKI']], [[[0.2, 0.3, 0.55, 0.1, 0.99]], ['Quarterly results']]] as const) {
      const cast = slide(tx as unknown as number[][], ts as unknown as string[]), opts = { ...DEFAULT_OPTIONS, style }
      const { sections } = planFixed(cast, opts, CANVAS_AR, none), part = sections.find(s => s.startMs === 3000)!
      assert.deepEqual([part.layout, part.whole, part.chosen, part.endMs], ['wide', 'title', undefined, 5000], `${style} ${ts[0]}`)
      assert.ok(sections.filter(s => s.startMs !== 3000).every(s => s.layout === 'vertical'))
    }
  }
  assert.equal(subEdit(slide(CARD, SAYS), { ...DEFAULT_OPTIONS, style: 'film' }, CANVAS_AR).sections.find(s => s.startMs === 3000)!.layout, 'vertical', 'the planner alone crops it')
})
test('a title the person gave to someone, words that fit, a texture, and words beside a large person keep the crop', () => {
  const at3 = (cast: Cast, o = {}) => planFixed(cast, { ...DEFAULT_OPTIONS, style: 'film', ...o }, CANVAS_AR, new Set()).sections.find(s => s.startMs === 3000)!.layout
  assert.equal(at3(slide(CARD, SAYS), { shots: { '3000': 0 } }), 'vertical')
  assert.equal(at3(slide([[0.44, 0.3, 0.12, 0.1, 0.99]], ['Results'])), 'vertical')
  assert.equal(at3(slide([[0.1, 0.2, 0.8, 0.5, 0.95]], ['l.l.I,l|1'])), 'vertical')
  assert.equal(at3(slide([[0.1, 0.2, 0.8, 0.5, 0.6]], ['ROCK'])), 'vertical')
  const beside = clip(8, t => ({ s: [face(0, 0.45)], ...(t >= 3000 && t < 5000 ? { tx: CARD, ts: SAYS } : {}) }), [3000, 5000])
  assert.equal(at3(beside), 'vertical')
})

test('subtitles and a channel’s name are not titles, however few shots they are in', () => {
  const wideShots = (cast: Cast) => (['auto', 'podcast', 'film'] as const).flatMap(style => planFixed(cast, { ...DEFAULT_OPTIONS, style }, CANVAS_AR, new Set()).sections.filter(s => s.layout === 'wide'))
  const says = { tx: [[0.2, 0.85, 0.6, 0.06, 0.99]], ts: ['and then we went home'] }, name = { tx: [[0.03, 0.05, 0.34, 0.06, 0.99]], ts: ['Galatta Plus'] }, talk = { s: [face(0, 0.45)] }
  for (const words of [says, name]) {
    assert.deepEqual(wideShots(clip(8, t => (t >= 3000 && t < 5000 ? words : talk), [3000, 5000])), [], 'one shot of it')
    assert.deepEqual(wideShots(clip(8, () => words, [4000])), [], 'one cut, all through')
    assert.deepEqual(wideShots(clip(8, () => words)), [], 'no cut')
  }
  // (subtitles placed higher: a new line every second; and two lines, the first of them over the bottom band)
  const line = (t: number) => { const w = 0.35 + 0.07 * (Math.floor(t / 1000) % 6); return { tx: [[0.5 - w / 2, 0.67, w, 0.06, 0.99]], ts: [`this is line ${Math.floor(t / 1000)}`] } }
  assert.deepEqual(wideShots(clip(12, line, [6000])).filter(s => !s.film), [], 'higher subtitles')
  assert.deepEqual(wideShots(clip(8, t => (t >= 3000 && t < 5000 ? { tx: [[0.2, 0.69, 0.6, 0.06, 0.99], [0.25, 0.77, 0.5, 0.06, 0.99]], ts: ['and then we all', 'went home again'] } : talk), [3000, 5000])), [], 'two lines')
  // (a name in the middle of the picture all clip long)
  assert.deepEqual(wideShots(clip(8, () => ({ tx: [[0.3, 0.3, 0.4, 0.06, 0.99]], ts: ['Galatta Plus'] }))), [])
})
test('an opening and a closing card are both shown whole', () => {
  const cast = clip(20, t => (t < 2000 ? { tx: [[0.25, 0.45, 0.5, 0.1, 0.99]], ts: ['THE BEGINNING'] } : t >= 18000 ? { tx: [[0.2, 0.45, 0.6, 0.1, 0.99]], ts: ['Thanks for watching'] } : { s: [face(0, 0.45)] }), [2000, 18000])
  for (const style of ['auto', 'podcast', 'film'] as const) assert.deepEqual(planFixed(cast, { ...DEFAULT_OPTIONS, style }, CANVAS_AR, new Set()).sections.filter(s => s.layout === 'wide').map(s => s.startMs), [0, 18000])
})
test('the same card at both ends, a title that moves or is typed on, and one read in pieces are titles; a name or lines that shift are not', () => {
  const wide = (cast: Cast) => planFixed(cast, { ...DEFAULT_OPTIONS, style: 'podcast' }, CANVAS_AR, new Set()).sections.filter(s => s.layout === 'wide').map(s => s.startMs)
  const talk = { s: [face(0, 0.45)] }, name = (t: string) => ({ tx: [[0.25, 0.45, 0.5, 0.1, 0.99]], ts: [t] })
  assert.deepEqual(wide(clip(20, t => (t < 2000 || t >= 18000 ? name('KALKI THE FILM') : talk), [2000, 18000])), [0, 18000], 'the film’s name at both ends')
  const at3 = (f: (k: number) => object) => wide(clip(8, t => (t >= 3000 && t < 5000 ? f((t - 3000) / 2000) : talk) as never, [3000, 5000]))
  for (const y of [0.53, 0.57, 0.63]) {
    assert.deepEqual(at3(k => ({ tx: [[0.3 - 0.06 * k, y, 0.4 + 0.12 * k, 0.1, 0.99]], ts: ['BIGGEST FUN RIDE'] })), [3000], `grows at ${y}`)
    assert.deepEqual(at3(k => ({ tx: [[0.2, y, 0.38 + 0.2 * k, 0.1, 0.99]], ts: ['BIGGEST FUN RIDE'.slice(0, 7 + Math.floor(k * 9))] })), [3000], `typed on at ${y}`)
    assert.deepEqual(at3(() => ({ tx: [0.1, 0.3, 0.5, 0.7].map(x => [x, y, 0.19, 0.1, 0.99]), ts: ['THE', 'BIGGEST', 'FUN', 'RIDE'] })), [3000], `in pieces at ${y}`)
  }
  assert.deepEqual(wide(clip(8, t => ({ tx: [[0.3, 0.3, t < 4000 ? 0.41 : 0.42, 0.06, 0.99]], ts: ['Galatta Plus'] }), [4000])), [], 'a name whose width shifts')
})
test('a title is found in a picture with black bars, and not asked for where it would not help', () => {
  const card = slide([[0.35, 0.4, 0.3, 0.1, 0.99]], ['Chapter two']), opts = { ...DEFAULT_OPTIONS, style: 'podcast' as const }, bars = { ...card, picture: [0, 0.13, 1, 0.74] }
  for (const cast of [card, bars]) assert.deepEqual(titleShots(cast, opts, CANVAS_AR), ['3000'])
  assert.deepEqual(titleShots(card, opts, 16 / 9), [])
  assert.deepEqual(planFixed(card, { ...opts, only: 0 }, CANVAS_AR, new Set()).sections, subEdit(card, { ...opts, only: 0 }, CANVAS_AR).sections)
})

test('a channel’s logo and subtitles are not a slide', () => {
  const talk = { s: [face(0, 0.45)] }, line = (y: number) => ({ tx: [[0.2, y, 0.3, 0.06, 0.99]], ts: ['Galatta Plus'], ac: [0.5, 0.5, 0.1] })
  const cuts = [2000, 4000, 6000, 8000, 10000]
  for (const y of [0.05, 0.85]) {
    const cast = clip(12, t => (Math.floor(t / 2000) % 2 ? line(y) : talk), cuts)
    assert.deepEqual(shotsToShowWhole(cast, subEdit(cast, { ...DEFAULT_OPTIONS, style: 'podcast' }, CANVAS_AR).sections), [])
  }
})

test('a crop beside someone seen from behind moves onto them', () => {
  const cast = clip(2, () => ({ hp: [[0.75, 0.6, 0.2, 1, -9, -9, -9, -9]] }))
  const path = cast.frames.map(() => ({ x: 0.34, y: 0, w: 0.32, h: 1 }))
  const s = { startMs: 0, endMs: 2000, from: 0, to: 23, layout: 'vertical', people: [], around: [], atCut: true, slots: [{ rect: { x: 0, y: 0, w: 1, h: 1 }, person: null, path }] } as PlanSection
  assert.ok(Math.abs(ontoBodies(cast, [s])[0].slots[0].path[0].x - 0.59) < 1e-9)
  // already in its middle, or following someone: untouched
  const near = clip(2, () => ({ hp: [[0.52, 0.6, 0.2, 1, -9, -9, -9, -9]] }))
  assert.equal(ontoBodies(near, [s])[0], s)
  const theirs = { ...s, people: [0] }
  assert.equal(ontoBodies(cast, [theirs])[0], theirs)
})

test('the panel’s shots leave out what the plan leaves out', () => {
  const me = face(0, 0.45), hand = face(2, 0.1, { a: 0.1, s: -1 })
  const cast = clip(4, () => ({ s: [me, hand], hp: [under(me)] }))
  const before = process.env.SUBEDIT_FIXES
  process.env.SUBEDIT_FIXES = 'people'
  try { assert.deepEqual(planClip(cast, DEFAULT_OPTIONS, [0, 4000]).shots[0].people, [0]) }
  finally { if (before === undefined) delete process.env.SUBEDIT_FIXES; else process.env.SUBEDIT_FIXES = before }
})
