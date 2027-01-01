// B-roll v2 task 10.1 (BROLL_LEARN): the editor's buttons and the export write what became of each shot the plan chose
// into broll_decisions (outcome, its reason); from broll_feedback only the action and the reason (never the note, the
// line or the prompt). The pure parts need no database; the last test runs on a local throwaway one only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { learnOn, learnFor, outcomeOf, OUTCOMES, PRESSABLE, pressedRow, outcomeRow, atExport, inClipOf } from './brollLearn'
import { FEEDBACK_ACTIONS, FEEDBACK_REASONS } from './aiBrollActions'
import { cleanAiBroll } from '@/lib/aiBrolls'

const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')

test('10.1: BROLL_LEARN is off unless set', () => {
  assert.equal(learnOn({}), false)
  assert.equal(learnOn({ BROLL_LEARN: ' ON ' }), true)
  assert.equal(learnOn({ BROLL_LEARN: 'off' }), false)
})

test('gate 10 checker 8: learnt from the listed accounts only (the team\'s) — never everyone, whatever else is set', () => {
  const env = { BROLL_LEARN: 'on', BROLL_LEARN_USERS: 'Team@shortcutapp.in, dev@shortcutapp.in', BROLL_V2_USERS: '' }
  assert.equal(learnFor('team@shortcutapp.in', env), true)
  assert.equal(learnFor(' DEV@shortcutapp.in ', env), true)
  assert.equal(learnFor('creator@gmail.com', env), false)
  assert.equal(learnFor('team@shortcutapp.in', { ...env, BROLL_LEARN: 'off' }), false)
  assert.equal(learnFor('anyone@gmail.com', { BROLL_LEARN: 'on' }), false, 'no list: nobody, not everyone')
  assert.equal(learnFor(null, env), false)
})

test('10.1: each button writes one outcome — a stock search is not one (nothing became of the shot)', () => {
  assert.ok(FEEDBACK_ACTIONS.includes('resize' as never), 'the one-tap full / half (9.4) is a button too')
  const got = FEEDBACK_ACTIONS.map(a => [a, outcomeOf(a)])
  assert.deepEqual(got, [['swap', 'swapped'], ['remake', 'remade'], ['remove', 'removed'], ['own', 'own'], ['find_stock', null], ['resize', 'resized']])
  for (const [, o] of got) if (o) assert.ok(OUTCOMES.includes(o))
  assert.ok(OUTCOMES.includes('kept'), 'what the export writes')
  assert.equal(outcomeOf('anything'), null)
})

const rows = [
  { n: 0, kind: 'full', chosen: true }, { n: 1, kind: 'punch', chosen: true }, { n: 2, kind: 'half', chosen: false },
  { n: 3, kind: 'half', chosen: true }, { n: 4, kind: 'stretch', chosen: true }, { n: 5, kind: 'pop', chosen: true },
]

test('gate 10 F3/F4 + checker 5: a press is on the decision the shot names (its plan.n), whatever a cut, a trim or a drag moved', () => {
  assert.equal(pressedRow(rows, 0)?.n, 0)
  assert.equal(pressedRow(rows, 3)?.n, 3)
  assert.equal(pressedRow(rows, 5)?.n, 5)
  assert.equal(pressedRow(rows, 1), null, 'a punch-in has no button')
  assert.equal(pressedRow(rows, 2), null, 'not chosen')
  assert.equal(pressedRow(rows, 4), null)
  assert.equal(pressedRow(rows, undefined), null, 'a shot put in by hand names none: nothing written')
  assert.equal(pressedRow(rows, '0'), null)
  assert.ok(!PRESSABLE.includes('corner' as never), 'the corner picture is gone (the owner)')
})

test('10.1: from the feedback, the action and the reason only — an odd reason is dropped, a note never kept', () => {
  assert.deepEqual(outcomeRow('remove', 'looks_fake'), { outcome: 'removed', reason: 'looks_fake' })
  assert.deepEqual(outcomeRow('remove', 'my mother is not like this'), { outcome: 'removed', reason: null })
  assert.equal(outcomeRow('find_stock', 'other'), null)
  for (const r of FEEDBACK_REASONS) assert.equal(outcomeRow('swap', r)?.reason, r)
})

const dec = (n: number, kind: string, outcome: string | null = null, outcome_reason: string | null = null) => ({ n, kind, chosen: true, outcome, outcome_reason })
const here = (ref: string, plannedRef = 'pixabay:1', shown = true) => ({ ref, plannedRef, shown })
const after = (rs: ReturnType<typeof dec>[], inClip: Map<number, ReturnType<typeof here>>) => {
  const u = new Map(atExport(rs, inClip).map(x => [x.n, x]))
  return rs.map(r => `${r.n}:${u.get(r.n)?.outcome ?? r.outcome ?? '-'}${(u.has(r.n) ? u.get(r.n)!.reason : r.outcome_reason) ? `(${u.has(r.n) ? u.get(r.n)!.reason : r.outcome_reason})` : ''}`).join(' ')
}

test('gate 10 F1: the export reads the clip — Remove then Undo is kept; Swap then Undo is kept', () => {
  assert.equal(after([dec(0, 'full', 'removed', 'looks_fake'), dec(1, 'half', 'swapped')], new Map([[0, here('pixabay:1')], [1, here('pixabay:1')]])), '0:kept 1:kept')
})

test('gate 10 F2: a shot deleted on the timeline or hidden with the eye is removed (no reason); Use my own stays own', () => {
  assert.equal(after([dec(0, 'full'), dec(1, 'pop'), dec(2, 'half', 'own'), dec(3, 'full', 'removed', 'wrong_idea')],
    new Map([[1, here('', '', false)]])), '0:removed 1:removed 2:own 3:removed(wrong_idea)')
})

test('gate 10 checker 4: Make again counts when its picture is in the clip — a remake that failed (or a chat that only replied) is kept', () => {
  assert.equal(after([dec(0, 'full', 'remade'), dec(1, 'full', 'remade')], new Map([[0, here('ai:new-asset')], [1, here('pixabay:1')]])), '0:remade 1:kept')
})

test('gate 10 F1: a picture changed with nothing pressed (a Swap by the candidates, an Undo past a remake) is swapped; a resize stays', () => {
  assert.equal(after([dec(0, 'full'), dec(1, 'half', 'resized'), dec(2, 'pop')], new Map([[0, here('pixabay:9')], [1, here('pixabay:1')], [2, here('', '')]])), '0:swapped 1:resized 2:kept')
  assert.deepEqual(atExport([dec(0, 'full', 'kept')], new Map([[0, here('pixabay:1')]])), [], 'nothing changed: nothing written (exported twice)')
  assert.deepEqual(atExport([{ ...dec(0, 'punch'), kind: 'punch' }], new Map()), [], 'a punch-in has no outcome')
})

test('gate 10 F1: the notes in the clip, by the decision they name — a shown one wins over a hidden copy', () => {
  const info = (ref: string, n: number) => ({ kind: 'video', start_ms: 0, end_ms: 1000, said: '', queries: [], alts: [{ ref }], at: 0, plan: { n, ref: 'pixabay:1' } })
  const m = inClipOf({ a: info('pixabay:1', 0) as never, b: info('pixabay:2', 0) as never, c: { ...info('x', 1), plan: undefined } as never }, id => id === 'b')
  assert.deepEqual([...m.entries()], [[0, { ref: 'pixabay:2', plannedRef: 'pixabay:1', shown: true }]])
})

test('gate 10: a save keeps the decision the worker named (plan), made safe', () => {
  const A = 'ai:00000000-0000-0000-0000-00000000abcd'
  const base = { kind: 'video', start_ms: 0, end_ms: 1000, said: '', queries: [], alts: [{ ref: A, title: 't' }], at: 0 }
  assert.deepEqual(cleanAiBroll({ ...base, plan: { n: 4, ref: A } })?.plan, { n: 4, ref: A })
  assert.equal(cleanAiBroll({ ...base, plan: { n: -1, ref: 'x' } })?.plan, undefined)
  assert.equal(cleanAiBroll({ ...base, plan: { n: 2.5, ref: 'x' } })?.plan, undefined)
  assert.equal(cleanAiBroll({ ...base, plan: { n: 1, ref: 'x'.repeat(300) } })?.plan?.ref.length, 80)
})

test('10.1: wired — the feedback sends the shot\'s decision, the export reads the clip, the size button sends its press', () => {
  const actions = readFileSync('src/server/services/aiBrollActions.ts', 'utf8')
  assert.match(actions, /recordOutcome\(userId, clipId, f\.action as string, f\.reason, s\.plan_n\)/)
  const exp = readFileSync('src/server/services/export.ts', 'utf8')
  assert.match(exp, /brollLearn'\)\.then\(m => m\.outcomesAtExport\(userId, clipId\)\)/)
  const editor = readFileSync('src/app/editor/[clipId]/EditorShell.tsx', 'utf8')
  assert.match(editor, /logAiBroll\('resize', b\)/)
  assert.match(editor, /plan_n: i\.plan\?\.n/)
})

test('gate 10: on a throwaway database — a press, Undo, a delete on the timeline, the eye, an export', { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }, async () => {
  process.env.BROLL_LEARN = 'on'; process.env.BROLL_LEARN_USERS = 'team@shortcutapp.in'
  const { default: sql } = await import('@/lib/db')
  const L = await import('./brollLearn')
  const U = '00000000-0000-0000-0000-0000000000a1', C = '00000000-0000-0000-0000-0000000000c1'
  await sql`DROP TABLE IF EXISTS broll_decisions, crop_boxes, segments, overlays, clips, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY, email text)`
  await sql`CREATE TABLE clips (id uuid PRIMARY KEY, user_id uuid, layers jsonb)`
  await sql`CREATE TABLE segments (id uuid PRIMARY KEY, clip_id uuid, hidden boolean NOT NULL DEFAULT false)`
  await sql`CREATE TABLE crop_boxes (id uuid PRIMARY KEY, segment_id uuid, slot_index int, hidden boolean NOT NULL DEFAULT false)`
  await sql`CREATE TABLE overlays (id uuid PRIMARY KEY, clip_id uuid, hidden boolean NOT NULL DEFAULT false)`
  // (the worker's table as Stage 6 made it: no outcome columns yet — the website adds them)
  await sql`CREATE TABLE broll_decisions (clip_id uuid NOT NULL REFERENCES clips(id) ON DELETE CASCADE, n int NOT NULL, beat text, kind text NOT NULL, src text NOT NULL,
    start_ms int NOT NULL, end_ms int NOT NULL, chosen boolean NOT NULL, value real NOT NULL, parts jsonb NOT NULL, reserves text[] NOT NULL DEFAULT '{}', why text,
    at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (clip_id, n))`
  await sql`INSERT INTO users VALUES (${U}, 'team@shortcutapp.in')`
  const seg = ['00000000-0000-0000-0000-0000000000s1', '00000000-0000-0000-0000-0000000000s2', '00000000-0000-0000-0000-0000000000s3'].map(x => x.replace(/s/g, 'e'))
  const pop = '00000000-0000-0000-0000-0000000000f1'
  const info = (n: number) => ({ kind: 'video', start_ms: 0, end_ms: 1000, said: '', queries: [], alts: [{ ref: `ai:00000000-0000-0000-0000-00000000000${n}`, title: 't' }], at: 0, plan: { n, ref: `ai:00000000-0000-0000-0000-00000000000${n}` } })
  // (shot 0 deleted on the timeline: its note gone from the save; 1 in the clip; 2 hidden by its box's eye; 3 a pop overlay, hidden)
  await sql`INSERT INTO clips VALUES (${C}, ${U}, ${sql.json({ aiBrolls: { [seg[1]]: info(1), [seg[2]]: info(2), [pop]: info(3) } } as never)})`
  await sql`INSERT INTO segments (id, clip_id) VALUES (${seg[1]}, ${C}), (${seg[2]}, ${C})`
  await sql`INSERT INTO crop_boxes (id, segment_id, slot_index, hidden) VALUES (gen_random_uuid(), ${seg[1]}, 0, false), (gen_random_uuid(), ${seg[2]}, 0, true)`
  await sql`INSERT INTO overlays (id, clip_id, hidden) VALUES (${pop}, ${C}, true)`
  for (const [n, kind] of [[0, 'full'], [1, 'full'], [2, 'half'], [3, 'pop'], [4, 'punch']] as const) {
    await sql`INSERT INTO broll_decisions (clip_id, n, kind, src, start_ms, end_ms, chosen, value, parts) VALUES (${C}, ${n}, ${kind}, 'ai', 0, 1000, true, 0.5, '{}'::jsonb)`
  }
  // Remove on shot 1 with a reason, then Undo (nothing sent): the export reads the clip
  await L.recordOutcome(U, C, 'remove', 'looks_fake', 1)
  assert.equal((await sql`SELECT outcome, outcome_reason FROM broll_decisions WHERE clip_id = ${C} AND n = 1`)[0].outcome, 'removed', 'one press, one outcome')
  await L.recordOutcome(U, C, 'remove', null, undefined as never)
  await L.outcomesAtExport(U, C)
  const got = await sql<{ n: number; outcome: string | null }[]>`SELECT n, outcome FROM broll_decisions WHERE clip_id = ${C} ORDER BY n`
  assert.deepEqual(got.map(r => `${r.n}:${r.outcome ?? '-'}`), ['0:removed', '1:kept', '2:removed', '3:removed', '4:-'])
  // (another account's clip: nothing written)
  await sql`UPDATE broll_decisions SET outcome = NULL WHERE clip_id = ${C}`
  await sql`UPDATE users SET email = 'creator@gmail.com'`
  await L.recordOutcome(U, C, 'remove', null, 1)
  await L.outcomesAtExport(U, C)
  assert.equal((await sql`SELECT count(*)::int AS k FROM broll_decisions WHERE clip_id = ${C} AND outcome IS NOT NULL`)[0].k, 0)
  await sql.end()
})
