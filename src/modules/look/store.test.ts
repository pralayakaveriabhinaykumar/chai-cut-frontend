import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ClipLook, LookRead } from '@/lib/shared/look'
import { redo, startHistory, undo } from '@/modules/editor/history'
import { changeLook, checkFootage, openLook, setLook, useLookStore } from './store'

;(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} }
const GRADE = { look: 'cinema', strength: 70 }, ENH = { strength: 'normal' as const, steady: true }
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
  const look = { enhance: ENH, grade: GRADE, parts: [] }, read = { v: 1, shots: [], kinds: [], start_ms: 0, end_ms: 1 } as unknown as LookRead
  openLook({ look, video_id: 'a', look_read: { status: 'done', video_id: 'a', read } }, { enhance: false, colour: false })
  assert.equal(useLookStore.getState().look, null); assert.equal(useLookStore.getState().read, null)
  openLook({ look, video_id: 'a', look_read: { status: 'done', video_id: 'b', read } }, { enhance: true, colour: false })
  assert.equal(useLookStore.getState().look?.grade, null); assert.equal(useLookStore.getState().read, null)
})

test('the check goes on with the panel closed, keeps a colour picked meanwhile, and never lands in another clip', async () => {
  const kind = { faults: ['dark'], noise: 0, table: 'x' }, read = { v: 1, start_ms: 0, end_ms: 4000, shots: [{ a: 0, b: 4000, kind: 0, steady: null }], kinds: [kind] } as unknown as LookRead
  let calls = 0
  globalThis.fetch = (async () => ({ ok: true, json: async () => (++calls < 3 ? { status: 'running', error: null, read: null } : { status: 'done', error: null, read }) })) as unknown as typeof fetch
  openLook({}, { enhance: true, colour: true })
  const going = checkFootage('c', [0, 4000], null, 5)
  setLook(changeLook(null, null, { grade: GRADE })); await going
  assert.deepEqual(useLookStore.getState().look, { enhance: ENH, grade: GRADE, parts: [] }); assert.equal(useLookStore.getState().checking, false)
  calls = 0
  const left = checkFootage('c', [0, 4000], null, 5); openLook({}, { enhance: true, colour: true }); await left
  assert.equal(useLookStore.getState().look, null); assert.equal(useLookStore.getState().read, null)
  globalThis.fetch = (async () => ({ ok: true, json: async () => ({ status: 'failed', error: 'No.', read: null }) })) as unknown as typeof fetch
  await checkFootage('c', [0, 4000], null, 5)
  assert.equal(useLookStore.getState().failed, 'No.'); assert.equal(useLookStore.getState().look, null); assert.equal(useLookStore.getState().checking, false)
})
