import { test, after } from 'node:test'
import assert from 'node:assert/strict'

// Needs DATABASE_URL: a local test database (one without jobs)
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '')
after(async () => { if (LOCAL) await (await import('@/lib/db')).default.end({ timeout: 2 }) })

test('health: a queue nobody takes from is told; a busy one is not', { skip: !LOCAL && 'needs a local DATABASE_URL' }, async t0 => {
  const sql = (await import('@/lib/db')).default, { health } = await import('./health')
  let t = Date.now()
  const look = async () => { const { ok, database, queue } = await health(t += 60_000); return [ok, database, queue] }
  const job = async (status: string, minutes: number) => (await sql`
    INSERT INTO jobs (type, payload, status, created_at, updated_at) VALUES ('render', '{"t":"health"}', ${status}, now() - make_interval(mins => ${minutes}), now() - make_interval(mins => ${minutes})) RETURNING id`)[0].id as string
  // (someone's own database: their jobs are left alone)
  if ((await sql`SELECT 1 FROM jobs LIMIT 1`).length) return t0.skip('this database has jobs of its own')
  assert.deepEqual(await look(), [true, true, true], 'nothing to do')
  await job('queued', 2)
  assert.deepEqual(await look(), [true, true, true], 'only just asked for')
  await job('queued', 15)
  assert.deepEqual(await look(), [false, true, false], 'waiting, and nobody works')
  const now = await job('processing', 1)
  assert.deepEqual(await look(), [true, true, true], 'busy')
  await sql`DELETE FROM jobs WHERE id = ${now}`
  await job('done', 3)
  assert.deepEqual(await look(), [true, true, true], 'one finished a moment ago')
  // (looked at once however many ask)
  await sql`DELETE FROM jobs WHERE status = 'done'`
  assert.equal((await health(t + 1000)).ok, true)
  assert.equal((await health(t + 6000)).ok, false)
  await sql`DELETE FROM jobs`
})
