import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { ensureLiveUpdatesTrigger, FUNCTION_SQL, TRIGGER_SQL } from './liveUpdatesSchema'
import { LIVE_CHANNEL } from '@/lib/liveEvents'

// The jobs trigger for live updates (spec 015 T071). Runs only against a THROWAWAY local Postgres
// (never QA or live): make one, then
//   LIVE_UPDATES_TEST_DB=postgres://lane@127.0.0.1:54329/postgres npx tsx --test src/server/services/liveUpdatesSchema.test.ts
const URL = process.env.LIVE_UPDATES_TEST_DB
const db = { skip: URL ? false : 'LIVE_UPDATES_TEST_DB (a throwaway local Postgres) not set' }

test('the trigger is small: one table, only status / read_pct changes, ids only', () => {
  assert.match(TRIGGER_SQL, /AFTER UPDATE OF status, payload ON jobs/)
  assert.match(TRIGGER_SQL, /FOR EACH ROW WHEN \(OLD\.status IS DISTINCT FROM NEW\.status OR/)
  assert.doesNotMatch(TRIGGER_SQL, /INSERT|DELETE/)
  assert.match(FUNCTION_SQL, /pg_notify\('live_updates'/)
  // every value is cut short, so the message can never pass Postgres's 8000-byte limit
  for (const k of ['type', 'status', "'user_id'", "'video_id'", "'clip_id'", "'read_pct'"]) assert.match(FUNCTION_SQL, new RegExp(`left\\([^)]*${k}`))
  assert.doesNotMatch(FUNCTION_SQL, /to_jsonb\(NEW\)|row_to_json/, 'never the whole row')
  // a full NOTIFY queue (a stuck listener) would make pg_notify fail, and with it the worker's UPDATE:
  // above half full it stays quiet instead (the pages' 30 s checks still see the change)
  assert.match(FUNCTION_SQL, /IF pg_notification_queue_usage\(\) < 0\.5 THEN/)
})

let sql: postgres.Sql
const SCHEMA = `lu_test_${process.pid}`
before(async () => {
  if (!URL) return
  sql = postgres(URL, { max: 3, onnotice: () => {} })
  await sql.unsafe(`CREATE SCHEMA ${SCHEMA}`)
  await sql.unsafe(`SET search_path TO ${SCHEMA}`)
})
after(async () => {
  if (!URL) return
  await sql.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`)
  await sql.end()
})

/** A connection whose tables are the test schema's */
const inSchema = () => postgres(URL!, { max: 1, onnotice: () => {}, connection: { search_path: SCHEMA } })

test('no jobs table: nothing made, no error', db, async () => {
  const s = inSchema()
  try {
    assert.equal(await ensureLiveUpdatesTrigger(s), false)
    const [f] = await s`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'live_updates_job' AND tgrelid = to_regclass('jobs')`  // (this schema's only: other test files run beside)
    assert.equal(f.n, 0)
  } finally { await s.end() }
})

test('a jobs table whose payload is not json: nothing made (a trigger that could fail is never added)', db, async () => {
  const s = inSchema()
  try {
    await s`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, status text, payload text)`
    assert.equal(await ensureLiveUpdatesTrigger(s), false)
    const [f] = await s`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'live_updates_job' AND tgrelid = to_regclass('jobs')`  // (this schema's only: other test files run beside)
    assert.equal(f.n, 0)
    await s`DROP TABLE jobs`
  } finally { await s.end() }
})

test('made once; a second call changes nothing; notices only on status / read_pct changes', db, async () => {
  const s = inSchema()
  const listener = postgres(URL!, { max: 1, onnotice: () => {} })
  try {
    await s`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text NOT NULL, status text NOT NULL,
      payload jsonb, error text, updated_at timestamptz DEFAULT now(), created_at timestamptz DEFAULT now())`
    assert.equal(await ensureLiveUpdatesTrigger(s), true)
    const [t1] = await s`SELECT oid FROM pg_trigger WHERE tgname = 'live_updates_job' AND tgrelid = 'jobs'::regclass`
    assert.ok(t1)
    assert.equal(await ensureLiveUpdatesTrigger(s), true)
    const [t2] = await s`SELECT oid FROM pg_trigger WHERE tgname = 'live_updates_job' AND tgrelid = 'jobs'::regclass`
    assert.equal(t2.oid, t1.oid, 'the trigger is not made again (that would lock jobs)')

    const got: string[] = []
    await listener.listen(LIVE_CHANNEL, p => { got.push(p) })
    const V = '22222222-2222-4333-8444-555555555555', U = '33333333-2222-4333-8444-555555555555'
    const [j] = await s`INSERT INTO jobs (type, status, payload) VALUES ('render', 'queued', ${s.json({ clip_id: V, user_id: U, big: 'x'.repeat(20_000) })}) RETURNING id`
    await s`UPDATE jobs SET updated_at = now() WHERE id = ${j.id}`                           // heartbeat: nothing
    await s`UPDATE jobs SET payload = payload || '{"other": 1}'::jsonb WHERE id = ${j.id}`   // other payload change: nothing
    await s`UPDATE jobs SET status = 'queued' WHERE id = ${j.id}`                           // same status: nothing
    await s`UPDATE jobs SET status = 'processing' WHERE id = ${j.id}`                       // 1
    await s`UPDATE jobs SET payload = payload || '{"read_pct": 40}'::jsonb WHERE id = ${j.id}` // 2
    await s`UPDATE jobs SET status = 'done' WHERE id = ${j.id}`                             // 3
    await new Promise(r => setTimeout(r, 300))
    assert.equal(got.length, 3, got.join('\n'))
    const first = JSON.parse(got[0])
    assert.deepEqual(first, { id: j.id, k: 'render', s: 'processing', u: U, v: null, c: V, p: null })
    assert.equal(JSON.parse(got[1]).p, '40')
    assert.equal(JSON.parse(got[2]).s, 'done')
    assert.ok(got.every(g => g.length < 400), 'small messages, whatever the payload holds')
  } finally { await listener.end(); await s.end() }
})

test('odd payloads (null, an array, a string, very long ids) never make the update fail', db, async () => {
  const s = inSchema()
  try {
    for (const p of [null, [1, 2], 'text', { video_id: 'v'.repeat(10_000), user_id: 5, read_pct: { a: 1 } }]) {
      const [j] = await s`INSERT INTO jobs (type, status, payload) VALUES ('transcribe', 'queued', ${p === null ? null : s.json(p as never)}) RETURNING id`
      await s`UPDATE jobs SET status = 'failed' WHERE id = ${j.id}`
      const [r] = await s`SELECT status FROM jobs WHERE id = ${j.id}`
      assert.equal(r.status, 'failed')
    }
  } finally { await s.end() }
})

test('a long transaction holding jobs makes the ensure give up quickly, not queue behind it', db, async () => {
  const s = inSchema()
  const holder = postgres(URL!, { max: 1, onnotice: () => {}, connection: { search_path: SCHEMA } })
  try {
    await s`DROP TRIGGER live_updates_job ON jobs`
    let release!: () => void
    const held = new Promise<void>(r => { release = r })
    const tx = holder.begin(async t => { await t`LOCK TABLE jobs IN ROW EXCLUSIVE MODE`; await held })
    await new Promise(r => setTimeout(r, 200))
    const t0 = Date.now()
    await assert.rejects(ensureLiveUpdatesTrigger(s, { lockTimeoutMs: 500 }))
    assert.ok(Date.now() - t0 < 3000)
    release()
    await tx
    assert.equal(await ensureLiveUpdatesTrigger(s), true)
  } finally { await holder.end(); await s.end() }
})
