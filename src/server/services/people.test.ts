import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'

// "Forget the people in my videos", on a throwaway Postgres. It makes its own tables, and a stand-in for the worker's footage_forget_people:
//   DATABASE_URL=postgres://postgres@127.0.0.1:55482/people DB_SSL=off npx tsx --test src/server/services/people.test.ts
// REAL_SCHEMA=1: the worker made its real tables and function in it already (k/proedit-lab/retcross.sh)
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), REAL = process.env.REAL_SCHEMA === '1'
const opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, A = id(1), B = id(2)
let sql: typeof import('@/lib/db').default, people: typeof import('./people'), r2: FakeR2

before(async () => {
  if (!LOCAL) return
  r2 = await startFakeR2(); useLocalTestSettings(r2)
  sql = (await import('@/lib/db')).default; people = await import('./people')
  // (a file is never deleted while a video uses it: fileDeletions.ts looks there)
  await sql`CREATE TABLE IF NOT EXISTS videos (id uuid PRIMARY KEY, user_id uuid)`; await sql`ALTER TABLE videos ADD COLUMN IF NOT EXISTS storage_path text`
  if (REAL) return
  await sql`DROP TABLE IF EXISTS footage_people, footage_corrections, pro_edit_briefs, pro_edit_jobs, users CASCADE`; await sql`DROP FUNCTION IF EXISTS footage_forget_people(uuid)`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
})
after(async () => { if (!LOCAL) return; await sql.end({ timeout: 2 }); await r2.close() })
beforeEach(async () => { if (LOCAL) { await sql`DELETE FROM users`; await sql`INSERT INTO users (id) VALUES (${A}), (${B})` } })

const tables = async () => {
  if (REAL) return
  await sql`CREATE TABLE IF NOT EXISTS footage_people (user_id uuid REFERENCES users(id) ON DELETE CASCADE, name text, vec jsonb)`
  await sql`CREATE TABLE IF NOT EXISTS footage_corrections (user_id uuid REFERENCES users(id) ON DELETE CASCADE, node_id text, field text, is_now jsonb)`
  await sql`CREATE TABLE IF NOT EXISTS pro_edit_jobs (id uuid PRIMARY KEY, user_id uuid REFERENCES users(id) ON DELETE CASCADE)`
  await sql`CREATE TABLE IF NOT EXISTS pro_edit_briefs (edit_id uuid PRIMARY KEY REFERENCES pro_edit_jobs(id) ON DELETE CASCADE, user_id uuid, status text, start jsonb, brief jsonb, media jsonb, answers jsonb, decided jsonb)`
  await sql.unsafe(`CREATE OR REPLACE FUNCTION footage_forget_people(who uuid) RETURNS void LANGUAGE sql AS $$ DELETE FROM footage_people WHERE user_id = who; DELETE FROM footage_corrections WHERE user_id = who AND field = 'name' $$`)
}
const BRIEF = { understood: 'Priya and Ravi at the beach.', says: [{ label: 'People', text: 'Priya most' }], notes: ['Priya talks'], plan: { main: 'p1', pace: 'calm' }, seen: [{ shot: 'c1s1', line: 'Priya runs.' }],
  questions: [{ id: 'main', ask: 'Who is the main person?', choices: [{ say: 'Priya', person: 'p1', set: { main: 'p1' } }, { say: 'Everyone equally' }] }] }
async function plan(user: string, n: number, status: string) {
  const edit = id(100 + n), media = { c1s1: `pro_edits/${edit}/brief/c1s1.jpg`, p1: `pro_edits/${edit}/brief/p1.jpg` }
  if (REAL) { const v = id(500 + n); await sql`INSERT INTO videos (id, user_id) VALUES (${v}, ${user})`; await sql`INSERT INTO pro_edit_jobs (id, user_id, video_id, status) VALUES (${edit}, ${user}, ${v}, 'done')` } else await sql`INSERT INTO pro_edit_jobs (id, user_id) VALUES (${edit}, ${user})`
  await sql`INSERT INTO pro_edit_briefs (edit_id, user_id, status, start, brief, media, answers, decided) VALUES (${edit}, ${user}, ${status}, '{}', ${sql.json(BRIEF)}, ${sql.json(media)}, ${status === 'answered' ? sql.json({ choices: { main: 0 }, names: { p1: 'Meera' } }) : null},
    ${status === 'answered' ? sql.json({ plan: { main: 'p1' }, style: '', answered: [{ id: 'main', ask: 'Who is the main person?', say: 'Priya' }] }) : null})`
  for (const k of Object.values(media)) r2.put(k)
  return { edit, media, row: async () => (await sql`SELECT * FROM pro_edit_briefs WHERE edit_id = ${edit}`)[0] as Record<string, any> }
}
const person = async (user: string, name: string) => { await sql`INSERT INTO footage_people (user_id, name, vec) VALUES (${user}, ${name}, '[1]')`; await sql`INSERT INTO footage_corrections (user_id, node_id, field, is_now) VALUES (${user}, 'p1', 'name', ${sql.json(name)})` }

test('names go out of a plan\'s words as whole words, in any script; ids and our own words stay', opts, () => {
  const { withoutNames } = people
  const v = { understood: 'Raj at Rajahmundry, with రాజు.', plan: { pace: 'calm', main: 'p1' }, says: [{ label: 'Calm', text: 'raj, mostly' }] }
  assert.deepEqual(withoutNames(v, ['Raj', 'రాజు', 'calm', 'p1']), { understood: 'this person at Rajahmundry, with this person.', plan: { pace: 'calm', main: 'p1' }, says: [{ label: 'Calm', text: 'this person, mostly' }] })
  assert.deepEqual(withoutNames({ say: 'A.B (c) laughs' }, ['A.B (c)', ' ']), { say: 'this person laughs' }, 'a name with signs in it is only a name')
  assert.equal(withoutNames(v, []), v)
})

test('where Pro edit never remembered anyone there is nothing to forget, and no error', { skip: !LOCAL || REAL }, async () => {
  await people.forgetPeople(A)
  assert.equal(await people.remembersPeople(A), false)
})

test('forgotten at once: people, names in their plans, the faces\' pictures; another creator\'s stay; pressed twice is as once', opts, async () => {
  await tables(); await person(A, 'Priya'); await person(A, 'Ravi'); await person(B, 'Priya')
  const done = await plan(A, 1, 'answered'), waits = await plan(A, 2, 'ready'), theirs = await plan(B, 3, 'answered'), before_ = await theirs.row()
  assert.equal(await people.remembersPeople(A), true)
  for (const press of [1, 2]) {
    assert.equal(await people.forgetPeople(A), true)
    assert.deepEqual((await sql`SELECT user_id, name FROM footage_people`).map(r => [r.user_id, r.name]), [[B, 'Priya']], `press ${press}`)
    const d = await done.row(), w = await waits.row()
    assert.doesNotMatch(JSON.stringify([d, w]), /Priya|Ravi|Meera/)
    assert.deepEqual([d.answers, d.decided.plan, d.brief.questions[0].choices[0].person, d.media], [{ choices: { main: 0 } }, { main: 'p1' }, 'p1', { c1s1: done.media.c1s1 }])
    assert.equal(w.brief.questions[0].choices[0].say, 'this person'); assert.deepEqual(w.media, waits.media, 'the plan that waits still shows who it asks about')
    assert.deepEqual([r2.files.has(done.media.p1), r2.files.has(done.media.c1s1), r2.files.has(waits.media.p1), r2.files.has(theirs.media.p1)], [false, true, true, true])
  }
  assert.deepEqual(await theirs.row(), before_)
})
test('storage down: never told it is all forgotten; the picture is written down, and the next press, or the sweep, deletes it', opts, async () => {
  await tables(); const { deleteNoted } = await import('./fileDeletions'), { r2: client } = await import('@/lib/r2'), send = client.send.bind(client)
  for (const [n, how] of ['press', 'sweep'].entries()) {
    await person(A, 'Priya'); const p = await plan(A, 5 + n, 'answered')
    // (all of it refused; or, the second time, answered with one error among them)
    client.send = (async (c: { constructor: { name: string } }) => { if (c.constructor.name !== 'DeleteObjectsCommand') return send(c as never); if (n) return { Errors: [{ Key: p.media.p1, Code: 'InternalError' }] }; throw new Error('storage is down') }) as never
    try { const said = await people.forgetReply(A); assert.equal(said.status, 503, how); assert.ok('error' in said.body && !('ok' in said.body)) } finally { client.send = send as never }
    assert.equal((await sql`SELECT 1 FROM footage_people WHERE user_id = ${A}`).length, 0, 'the names and faces are gone all the same')
    assert.equal(r2.files.has(p.media.p1), true)
    if (how === 'press') assert.deepEqual(await people.forgetReply(A), { status: 200, body: { ok: true } }); else assert.equal(await deleteNoted(), 0)
    assert.equal(r2.files.has(p.media.p1), false, how); assert.equal((await sql`SELECT 1 FROM file_deletions`).length, 0)
  }
})
test('the worker has not made its function yet: an error, not "forgotten", and nothing half done', { skip: !LOCAL || REAL }, async () => {
  await tables(); await person(A, 'Priya'); const p = await plan(A, 8, 'answered'), was = await p.row(); await sql`DROP FUNCTION footage_forget_people(uuid)`
  await assert.rejects(people.forgetPeople(A), /not there/); assert.equal((await people.forgetReply(A)).status, 500)
  assert.deepEqual(await p.row(), was); assert.equal((await sql`SELECT 1 FROM footage_people`).length, 1)
  await tables(); assert.equal(await people.forgetPeople(A), true)
})
test('both presses at the same moment', opts, async () => {
  await tables(); await person(A, 'Priya'); const p = await plan(A, 4, 'answered')
  await Promise.all([people.forgetPeople(A), people.forgetPeople(A)])
  assert.doesNotMatch(JSON.stringify(await p.row()), /Priya/); assert.equal((await sql`SELECT 1 FROM footage_people WHERE user_id = ${A}`).length, 0)
})
