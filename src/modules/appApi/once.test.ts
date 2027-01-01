import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// One tap, one action (once.ts), against Postgres: DATABASE_URL=… npx tsx --test src/modules/appApi/once.test.ts
const db = { skip: process.env.DATABASE_URL ? false : 'DATABASE_URL not set' }
let sql: typeof import('@/lib/db').default
let once: typeof import('./once').once
const users: string[] = []
const req = (key?: string) => new NextRequest('http://localhost/x', { method: 'POST', headers: key ? { 'idempotency-key': key } : {} })
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

before(async () => {
  if (db.skip) return
  sql = (await import('@/lib/db')).default; once = (await import('./once')).once
  for (const n of [1, 2]) users.push((await sql<{ id: string }[]>`INSERT INTO users (email) VALUES (${`once-${n}-${crypto.randomUUID()}@example.test`}) RETURNING id`)[0].id)
})
after(async () => { if (!db.skip) { await sql`DELETE FROM users WHERE id = ANY(${users})`; await sql.end({ timeout: 2 }) } })

test('the same tap 20 times at once, and again later: done once, one answer', db, async () => {
  let runs = 0
  const go = () => once(req('tap-aaaaaaaa'), users[0], 'export:1', async () => { await sleep(300); return { id: ++runs } })
  const all = await Promise.all(Array.from({ length: 20 }, go))
  assert.deepEqual(new Set(all.map(a => a.id)), new Set([1]))
  assert.deepEqual(await go(), { id: 1 })
})

test('a tap that failed can be sent again; its message is the action’s own', db, async () => {
  let runs = 0
  const go = () => once(req('tap-bbbbbbbb'), users[0], 'export:1', async () => { if (++runs === 1) throw Object.assign(new Error('short'), { status: 402 }); return 'ok' })
  await assert.rejects(go(), (e: { status?: number }) => e.status === 402)
  assert.equal(await go(), 'ok')
})

test('another person, or another action, never gets this tap’s answer', db, async () => {
  await once(req('tap-cccccccc'), users[0], 'export:1', async () => 'mine')
  assert.equal(await once(req('tap-cccccccc'), users[1], 'export:1', async () => 'theirs'), 'theirs')
  await assert.rejects(once(req('tap-cccccccc'), users[0], 'export:2', async () => 'x'), (e: { code?: string }) => e.code === 'key_reused')
})

test('no key runs as before; a made-up key is refused', db, async () => {
  let runs = 0
  for (const _ of [1, 2]) await once(req(), users[0], 'export:1', async () => ++runs)
  assert.equal(runs, 2)
  await assert.rejects(once(req('a b'), users[0], 'x', async () => 1), (e: { status?: number }) => e.status === 400)
})

test('a tap whose server stopped half-way never runs again: its charge may have gone through', db, async () => {
  await sql`INSERT INTO app_taps (user_id, key, what, at) VALUES (${users[0]}, 'tap-dddddddd', 'export:1', now() - interval '1 hour')`
  let runs = 0
  await assert.rejects(once(req('tap-dddddddd'), users[0], 'export:1', async () => ++runs, 500), (e: { code?: string }) => e.code === 'still_working')
  assert.equal(runs, 0)
})
