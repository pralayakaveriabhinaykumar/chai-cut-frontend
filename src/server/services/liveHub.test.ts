import { test } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { createLiveHub, startPgSource, listenUrl } from './liveHub'
import { ensureLiveUpdatesTrigger } from './liveUpdatesSchema'

const A = 'aaaaaaaa-2222-4333-8444-555555555555'
const B = 'bbbbbbbb-2222-4333-8444-555555555555'
const V = 'cccccccc-2222-4333-8444-555555555555'
const C = 'dddddddd-2222-4333-8444-555555555555'
const J = 'eeeeeeee-2222-4333-8444-555555555555'
const notice = (o: Record<string, unknown>) => JSON.stringify({ id: J, k: 'render', s: 'done', ...o })

function fakeLookup(owners: Record<string, string>) {
  const calls: string[] = []
  return {
    calls,
    byVideo: async (id: string) => { calls.push(`v:${id}`); return owners[id] ?? null },
    byClip: async (id: string) => { calls.push(`c:${id}`); return owners[id] ?? null },
  }
}

test('an event goes only to its own account’s tabs, with no account id in it', async () => {
  const hub = createLiveHub({ lookup: fakeLookup({}) })
  const a: string[] = [], a2: string[] = [], b: string[] = []
  hub.open(A, f => a.push(f)); hub.open(A, f => a2.push(f)); hub.open(B, f => b.push(f))
  await hub.deliver(notice({ u: A, c: C }))
  assert.equal(a.length, 1); assert.equal(a2.length, 1); assert.equal(b.length, 0)
  assert.equal(a[0], `event: job\ndata: ${JSON.stringify({ id: J, kind: 'render', status: 'done', clipId: C })}\n\n`)
  assert.ok(!a[0].includes(A))
})

test('no account id in the job: the owner is found from its video, else its clip, once (cached)', async () => {
  const lookup = fakeLookup({ [V]: A, [C]: B })
  const hub = createLiveHub({ lookup })
  const a: string[] = [], b: string[] = []
  hub.open(A, f => a.push(f)); hub.open(B, f => b.push(f))
  await hub.deliver(notice({ v: V, s: 'processing' }))
  await hub.deliver(notice({ v: V, s: 'done' }))
  await hub.deliver(notice({ c: C }))
  assert.equal(a.length, 2); assert.equal(b.length, 1)
  assert.deepEqual(lookup.calls, [`v:${V}`, `c:${C}`])
})

test('nobody listening on this copy: no lookups at all', async () => {
  const lookup = fakeLookup({ [V]: A })
  const hub = createLiveHub({ lookup })
  await hub.deliver(notice({ v: V }))
  assert.deepEqual(lookup.calls, [])
})

test('an unknown owner, garbage, pings: nothing sent, nothing thrown', async () => {
  const lookup = fakeLookup({})
  const hub = createLiveHub({ lookup: { ...lookup, byVideo: async () => { throw new Error('db down') } } })
  const a: string[] = []
  hub.open(A, f => a.push(f))
  await hub.deliver(notice({ v: V }))
  await hub.deliver('nonsense')
  await hub.deliver(JSON.stringify({ ping: 'x' }))
  await hub.deliver(notice({}))
  assert.equal(a.length, 0)
})

test('a broken tab does not stop the others', async () => {
  const hub = createLiveHub({ lookup: fakeLookup({}) })
  const a: string[] = []
  hub.open(A, () => { throw new Error('closed') }); hub.open(A, f => a.push(f))
  await hub.deliver(notice({ u: A }))
  assert.equal(a.length, 1)
})

test('per-account cap and a cap per website copy; closing frees the place', () => {
  const hub = createLiveHub({ lookup: fakeLookup({}), maxPerUser: 2, maxTotal: 3 })
  const c1 = hub.open(A, () => {}), c2 = hub.open(A, () => {})
  assert.equal(typeof c1, 'function'); assert.equal(typeof c2, 'function')
  assert.equal(hub.open(A, () => {}), 'user_cap')
  assert.equal(typeof hub.open(B, () => {}), 'function')
  assert.equal(hub.open(B, () => {}), 'full')
  ;(c1 as () => void)()
  ;(c1 as () => void)()   // twice is harmless
  assert.deepEqual(hub.counts(), { total: 2, users: 2 })
  assert.equal(typeof hub.open(A, () => {}), 'function')
})

test('listen address: a direct one when the pool goes through PgBouncer, none if there is no direct one', () => {
  assert.equal(listenUrl({ DATABASE_URL: 'pg://main' }), 'pg://main')
  assert.equal(listenUrl({ DATABASE_URL: 'pg://bouncer', DB_POOLER: 'on' }), null)
  assert.equal(listenUrl({ DATABASE_URL: 'pg://bouncer', DB_POOLER: 'on', DATABASE_DIRECT_URL: 'pg://direct' }), 'pg://direct')
  assert.equal(listenUrl({ DATABASE_URL: 'pg://main', LIVE_UPDATES_DB_URL: 'pg://own' }), 'pg://own')
  assert.equal(listenUrl({}), null)
})

// Two website copies, one database: a job's change made in the database reaches both (spec T071
// "progress arrives on another website copy"). A THROWAWAY local Postgres only:
//   LIVE_UPDATES_TEST_DB=postgres://lane@127.0.0.1:54329/postgres npx tsx --test src/server/services/liveHub.test.ts
const URL = process.env.LIVE_UPDATES_TEST_DB
test('a job update in the database reaches the tabs on two website copies', { skip: URL ? false : 'LIVE_UPDATES_TEST_DB not set' }, async () => {
  const SCHEMA = `lu_hub_${process.pid}`
  const admin = postgres(URL!, { max: 1, onnotice: () => {} })
  await admin.unsafe(`CREATE SCHEMA ${SCHEMA}`)
  const s = postgres(URL!, { max: 1, onnotice: () => {}, connection: { search_path: SCHEMA } })
  const sources: Array<{ stop: () => Promise<void> }> = []
  try {
    await s`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text NOT NULL, status text NOT NULL, payload jsonb)`
    assert.equal(await ensureLiveUpdatesTrigger(s), true)
    const copy1 = createLiveHub({ lookup: fakeLookup({}) }), copy2 = createLiveHub({ lookup: fakeLookup({}) })
    const t1: string[] = [], t2: string[] = [], other: string[] = []
    copy1.open(A, f => t1.push(f)); copy2.open(A, f => t2.push(f)); copy2.open(B, f => other.push(f))
    sources.push(await startPgSource({ url: URL!, ssl: false, onPayload: p => copy1.deliver(p) }))
    sources.push(await startPgSource({ url: URL!, ssl: false, onPayload: p => copy2.deliver(p) }))
    const [j] = await s`INSERT INTO jobs (type, status, payload) VALUES ('render', 'queued', ${s.json({ user_id: A, clip_id: C })}) RETURNING id`
    await s`UPDATE jobs SET status = 'processing' WHERE id = ${j.id}`
    await new Promise(r => setTimeout(r, 400))
    assert.equal(t1.length, 1); assert.equal(t2.length, 1); assert.equal(other.length, 0)
    assert.match(t1[0], /"status":"processing"/)
  } finally {
    for (const src of sources) await src.stop()
    await s.end()
    await admin.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`)
    await admin.end()
  }
})
