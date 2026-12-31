import assert from 'node:assert/strict'
import { test } from 'node:test'
import { goTo, type ClipLook, type EnhanceChoice, type LookRead } from '@/lib/shared/look'
import { redo, startHistory, undo } from '@/modules/editor/history'
import { almostSame } from './sample'
import { changeLook, checkFootage, makeEnhance, makeGrade, openLook, setLook, useLookStore } from './store'

;(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} }
const GRADE = { look: 'cinema', strength: 70 }, ENH: EnhanceChoice = { strength: 'normal', steps: ['steady', 'light'], anyway: [] }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

test('undo brings back exactly what was there, step by step; redo too', async () => {
  const saved: ClipLook = { enhance: null, grade: { look: 'reel', strength: 40 }, parts: [{ a: 0, b: 900, grade: null }] }
  openLook({ look: saved }, { enhance: true, colour: true })
  const first = JSON.stringify(useLookStore.getState().look), stop = startHistory()
  setLook(changeLook(useLookStore.getState().look, null, { enhance: ENH })); await wait(700)
  setLook(changeLook(useLookStore.getState().look, null, { grade: GRADE })); await wait(700)
  undo(); assert.deepEqual(useLookStore.getState().look?.enhance, ENH); assert.equal(useLookStore.getState().look?.grade?.look, 'reel')
  undo(); assert.equal(JSON.stringify(useLookStore.getState().look), first)
  redo(); assert.deepEqual(useLookStore.getState().look?.enhance, ENH)
  stop()
})

test('one part changes alone; the whole clip takes its parts with it, but not their other tool', () => {
  let l = changeLook(null, { a: 1000, b: 2000 }, { grade: GRADE })
  assert.deepEqual(l, { enhance: null, grade: null, parts: [{ a: 1000, b: 2000, grade: GRADE }] })
  l = changeLook(l, { a: 1000, b: 2000 }, { enhance: ENH })
  assert.equal(l?.parts.length, 1)
  l = changeLook(l, null, { grade: { look: 'vivid', strength: 100 } })
  assert.deepEqual(l?.parts, [{ a: 1000, b: 2000, enhance: ENH }])
  assert.equal(changeLook(changeLook(l, null, { grade: null }), null, { enhance: null }), null, 'nothing left on is nothing saved')
})

test('a switch that is off shows nothing of its tool, and measurements of another video are not used', () => {
  const look = { enhance: ENH, grade: GRADE, parts: [] }, read = { v: 2, shots: [], kinds: [], start_ms: 0, end_ms: 1 } as unknown as LookRead
  openLook({ look, video_id: 'a', look_read: { status: 'done', video_id: 'a', read } }, { enhance: false, colour: false })
  assert.equal(useLookStore.getState().look, null); assert.equal(useLookStore.getState().read, null)
  openLook({ look, video_id: 'a', look_read: { status: 'done', video_id: 'b', read } }, { enhance: true, colour: false })
  assert.equal(useLookStore.getState().look?.grade, null); assert.equal(useLookStore.getState().read, null)
})

test('the check goes on with the panel closed, keeps a colour picked meanwhile, and never lands in another clip', async () => {
  const kind = { faults: ['dark'], noise: 0, cast: null, light: 'x', depth: null }, read = { v: 2, start_ms: 0, end_ms: 4000, shots: [{ a: 0, b: 4000, kind: 0, steady: null }], kinds: [kind] } as unknown as LookRead
  let calls = 0
  globalThis.fetch = (async () => ({ ok: true, json: async () => (++calls < 3 ? { status: 'running', error: null, read: null } : { status: 'done', error: null, read }) })) as unknown as typeof fetch
  openLook({}, { enhance: true, colour: true })
  const going = checkFootage('c', [0, 4000], 5)
  setLook(changeLook(null, null, { grade: GRADE })); await going
  assert.deepEqual(useLookStore.getState().look, { enhance: null, grade: GRADE, parts: [] }, 'measuring changes nothing'); assert.ok(useLookStore.getState().read); assert.equal(useLookStore.getState().checking, false)
  calls = 0
  const left = checkFootage('c', [0, 4000], 5); openLook({}, { enhance: true, colour: true }); await left
  assert.equal(useLookStore.getState().look, null); assert.equal(useLookStore.getState().read, null)
  globalThis.fetch = (async () => ({ ok: true, json: async () => ({ status: 'failed', error: 'No.', read: null }) })) as unknown as typeof fetch
  await checkFootage('c', [0, 4000], 5)
  assert.equal(useLookStore.getState().failed, 'No.'); assert.equal(useLookStore.getState().look, null); assert.equal(useLookStore.getState().checking, false)
})

test('one step back at a time and to the original, for each tool alone, also after the clip is opened again; a slider moved is one step', () => {
  openLook({}, { enhance: true, colour: true })
  makeEnhance(null, ENH, 'Brighten'); makeGrade(null, GRADE, 'Cinematic')
  for (const strength of [60, 50, 40]) makeGrade(null, { ...GRADE, strength }, 'Strength', true)
  const saved = JSON.parse(JSON.stringify(useLookStore.getState().look))
  openLook({ look: saved }, { enhance: true, colour: true })
  const t = () => useLookStore.getState().look!
  assert.deepEqual(t().trail!.grade!.made.map(m => m.name), ['Cinematic', 'Strength'])
  setLook(goTo(t(), 'grade', 1)); assert.equal(t().grade!.strength, 70)
  setLook(goTo(t(), 'grade', 0)); assert.equal(t().grade, null); assert.deepEqual(t().enhance, ENH, 'the other tool stays')
  setLook(goTo(t(), 'grade', 2)); assert.equal(t().grade!.strength, 40)
  makeGrade(null, null, 'No colour'); assert.equal(t().grade, null); setLook(goTo(t(), 'grade', 2)); assert.equal(t().grade!.strength, 40, 'taking it off is a step too')
})

test('Normal, then Light, then Normal again goes back to the version made: nothing is measured, made or asked for a second time; looks too', () => {
  let calls = 0; globalThis.fetch = (async () => { calls++; throw new Error('no call') }) as unknown as typeof fetch
  openLook({}, { enhance: true, colour: true })
  const of = (t: 'enhance' | 'grade') => { const x = useLookStore.getState().look!.trail![t]!; return [x.at, x.made.map(m => m.name).join()] }
  makeEnhance(null, ENH, 'Normal'); makeEnhance(null, { ...ENH, strength: 'light' }, 'Light')
  openLook({ look: JSON.parse(JSON.stringify(useLookStore.getState().look)) }, { enhance: true, colour: true })
  makeEnhance(null, { ...ENH }, 'Normal'); assert.deepEqual(of('enhance'), [1, 'Normal,Light']); assert.equal(useLookStore.getState().look!.enhance!.strength, 'normal')
  makeEnhance({ a: 0, b: 500 }, { ...ENH }, 'Normal, one part'); assert.deepEqual(of('enhance'), [2, 'Normal,Normal, one part'], 'the same on one part only is another thing')
  makeGrade(null, GRADE, 'Cinematic'); makeGrade(null, { look: 'vivid', strength: 70 }, 'Vivid'); makeGrade(null, { ...GRADE }, 'Cinematic'); assert.deepEqual(of('grade'), [1, 'Cinematic,Vivid'])
  makeGrade(null, { ...GRADE, strength: 71 }, 'Strength', true); makeGrade(null, GRADE, 'Strength', true); assert.deepEqual(of('grade'), [2, 'Cinematic,Strength'], 'a slider passing an old value stays where it is')
  assert.equal(calls, 0)
})

test('two suggested looks that come out almost the same on a picture are found, different ones are not', () => {
  const px = (f: (i: number) => number[]) => ({ data: Uint8ClampedArray.from({ length: 28 * 60 }, (_, i) => [...f(Math.floor(i / 28)), 255][i % 4]) })
  const night = px(i => [i / 6, i / 6, i / 5]), day = px(i => [60 + i * 3, 90 + i * 2, 200 - i * 2])
  assert.ok(almostSame(night, ['reel', 'reel_warm']), 'in the dark')
  assert.equal(almostSame(day, ['cinema', 'bw_punch']), null)
})
