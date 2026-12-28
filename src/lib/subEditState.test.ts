import { test } from 'node:test'
import assert from 'node:assert/strict'
import { subEditStateOf, subEditLook, mmcSubEditAfterOn, STOPPED } from './subEditState'

// Sub-edit's state from the clip's latest auto track_subjects job (subjects.ts subEditStatus), and what the clip
// board shows for it. Jobs from Make my clips (payload.from_mmc, the worker's MMC_SUBEDIT_AFTER) never show an error.
//   npx tsx --test src/lib/subEditState.test.ts

const EST = 40_000
const row = (o: Partial<{ status: string; error: string | null; working: number; ahead: number; from_mmc: string | null }>) =>
  ({ status: 'queued', error: null, working: 0, ahead: 0, from_mmc: null, ...o })

test('no job: none, from the button', () => {
  assert.deepEqual(subEditStateOf(undefined, EST), { status: 'none', origin: 'button', error: null, elapsed_ms: null, ahead: null, estimate_ms: EST })
})

test('origin: mmc only when the payload says from_mmc true', () => {
  assert.equal(subEditStateOf(row({ from_mmc: 'true' }), EST).origin, 'mmc')
  assert.equal(subEditStateOf(row({ from_mmc: null }), EST).origin, 'button')
  assert.equal(subEditStateOf(row({ from_mmc: 'false' }), EST).origin, 'button')
})

test('button: queued has the jobs ahead, processing the time since the worker started', () => {
  assert.deepEqual(subEditStateOf(row({ status: 'queued', ahead: 3 }), EST),
    { status: 'queued', origin: 'button', error: null, elapsed_ms: null, ahead: 3, estimate_ms: EST })
  assert.deepEqual(subEditStateOf(row({ status: 'processing', working: 1234.6 }), EST),
    { status: 'processing', origin: 'button', error: null, elapsed_ms: 1235, ahead: null, estimate_ms: EST })
})

test('mmc: queued and processing are shown as for the button', () => {
  const q = subEditStateOf(row({ status: 'queued', ahead: 2, from_mmc: 'true' }), EST)
  assert.equal(q.status, 'queued'); assert.equal(q.ahead, 2); assert.equal(q.origin, 'mmc')
  const p = subEditStateOf(row({ status: 'processing', working: 500, from_mmc: 'true' }), EST)
  assert.equal(p.status, 'processing'); assert.equal(p.elapsed_ms, 500)
})

test('button: a failure says why in plain words (unchanged)', () => {
  assert.deepEqual(subEditStateOf(row({ status: 'failed', error: 'No people could be found in 12 frames' }), EST),
    { status: 'failed', origin: 'button', error: 'No people could be found in this clip.', elapsed_ms: null, ahead: null, estimate_ms: EST })
  assert.equal(subEditStateOf(row({ status: 'failed', error: 'Modal timeout' }), EST).error, 'Sub-edit didn\u2019t work this time. Try again.')
})

test('mmc: a failure is silent — the clip keeps its framing, nothing to show', () => {
  for (const error of ['Modal timeout', 'No people could be found', 'No one could be followed', null]) {
    assert.deepEqual(subEditStateOf(row({ status: 'failed', error, from_mmc: 'true' }), EST),
      { status: 'none', origin: 'mmc', error: null, elapsed_ms: null, ahead: null, estimate_ms: EST })
  }
})

test('stopped stays stopped, from either', () => {
  assert.equal(subEditStateOf(row({ status: 'failed', error: STOPPED }), EST).status, 'stopped')
  const m = subEditStateOf(row({ status: 'failed', error: STOPPED, from_mmc: 'true' }), EST)
  assert.equal(m.status, 'stopped'); assert.equal(m.error, null); assert.equal(m.origin, 'mmc')
})

test('done: done, from either (the worker may have left the clip as it was)', () => {
  assert.equal(subEditStateOf(row({ status: 'done' }), EST).status, 'done')
  assert.equal(subEditStateOf(row({ status: 'done', from_mmc: 'true' }), EST).status, 'done')
})

test('the board: framing only for mmc work with the site switch on; else the usual Sub-editing', () => {
  assert.equal(subEditLook({ busy: false, origin: 'mmc' }, true), 'none')
  assert.equal(subEditLook({ busy: false, origin: 'button' }, true), 'none')
  assert.equal(subEditLook({ busy: true, origin: 'mmc' }, true), 'framing')
  assert.equal(subEditLook({ busy: true, origin: 'mmc' }, false), 'working')
  assert.equal(subEditLook({ busy: true, origin: 'button' }, true), 'working')
  assert.equal(subEditLook({ busy: true, origin: 'button' }, false), 'working')
})

test('the site switch: only the exact word on', () => {
  assert.equal(mmcSubEditAfterOn('on'), true)
  assert.equal(mmcSubEditAfterOn(undefined), false)
  assert.equal(mmcSubEditAfterOn('off'), false)
  assert.equal(mmcSubEditAfterOn('ON'), false)
  assert.equal(mmcSubEditAfterOn('true'), false)
})
