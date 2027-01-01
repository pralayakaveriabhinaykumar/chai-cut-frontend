// B-roll v2 task 10.1 (BROLL_LEARN): the editor's buttons and the export write what became of each shot the plan chose
// into broll_decisions (outcome, its reason); from broll_feedback only the action and the reason (never the note, the
// line or the prompt). Pure parts only: these tests never connect to a database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { learnOn, outcomeOf, OUTCOMES, pickDecision, outcomeRow } from './brollLearn'
import { FEEDBACK_ACTIONS, FEEDBACK_REASONS } from './aiBrollActions'

test('10.1: BROLL_LEARN is off unless set', () => {
  assert.equal(learnOn({}), false)
  assert.equal(learnOn({ BROLL_LEARN: ' ON ' }), true)
  assert.equal(learnOn({ BROLL_LEARN: 'off' }), false)
})

test('10.1: each button writes one outcome — a stock search is not one (nothing became of the shot)', () => {
  assert.ok(FEEDBACK_ACTIONS.includes('resize' as never), 'the one-tap full / half (9.4) is a button too')
  const got = FEEDBACK_ACTIONS.map(a => [a, outcomeOf(a)])
  assert.deepEqual(got, [['swap', 'swapped'], ['remake', 'remade'], ['remove', 'removed'], ['own', 'own'], ['find_stock', null], ['resize', 'resized']])
  for (const [, o] of got) if (o) assert.ok(OUTCOMES.includes(o))
  assert.ok(OUTCOMES.includes('kept'), 'what the export writes')
  assert.equal(outcomeOf('anything'), null)
})

test('10.1: the press is matched to the plan\'s chosen shot at its time — never a punch-in, a stretch or one not chosen', () => {
  const rows = [
    { n: 0, kind: 'full', chosen: true, start_ms: 2000, end_ms: 5000 },
    { n: 1, kind: 'punch', chosen: true, start_ms: 6000, end_ms: 7000 },
    { n: 2, kind: 'half', chosen: false, start_ms: 9000, end_ms: 11000 },
    { n: 3, kind: 'half', chosen: true, start_ms: 9400, end_ms: 11800 },
    { n: 4, kind: 'stretch', chosen: true, start_ms: 12000, end_ms: 14000 },
  ]
  assert.equal(pickDecision(rows, 2000)?.n, 0)
  assert.equal(pickDecision(rows, 2600)?.n, 0, 'the final look or the fitting may move a shot a little')
  assert.equal(pickDecision(rows, 9300)?.n, 3)
  assert.equal(pickDecision(rows, 6000), null, 'a punch-in has no button')
  assert.equal(pickDecision(rows, 12000), null)
  assert.equal(pickDecision(rows, 30000), null, 'nothing near: nothing written')
})

test('10.1: from the feedback, the action and the reason only — an odd reason is dropped, a note never kept', () => {
  assert.deepEqual(outcomeRow('remove', 'looks_fake'), { outcome: 'removed', reason: 'looks_fake' })
  assert.deepEqual(outcomeRow('remove', 'my mother is not like this'), { outcome: 'removed', reason: null })
  assert.equal(outcomeRow('find_stock', 'other'), null)
  for (const r of FEEDBACK_REASONS) assert.equal(outcomeRow('swap', r)?.reason, r)
})

test('10.1: wired — the feedback writes its outcome, the export writes "kept", the size button sends its press', () => {
  const actions = readFileSync('src/server/services/aiBrollActions.ts', 'utf8')
  assert.match(actions, /recordOutcome\(clipId, f\.action as string, f\.reason, shot\.start_ms\)/)
  const exp = readFileSync('src/server/services/export.ts', 'utf8')
  assert.match(exp, /brollLearn'\)\.then\(m => m\.keptAtExport\(clipId\)\)/)
  const editor = readFileSync('src/app/editor/[clipId]/EditorShell.tsx', 'utf8')
  assert.match(editor, /logAiBroll\('resize', b\)/)
})
