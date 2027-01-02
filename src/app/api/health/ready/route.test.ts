import { test } from 'node:test'
import assert from 'node:assert/strict'

// Needs TEST_DATABASE_URL (a local scratch database with the jobs table); skipped without one
const url = process.env.TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

test('ready: a stuck job queue keeps no website release out; /api/health still tells it', { skip: !url }, async () => {
  const { default: sql } = await import('@/lib/db')
  const [j] = await sql`INSERT INTO jobs (type, payload, status, updated_at) VALUES ('render', '{}', 'queued', now() - interval '1 hour') RETURNING id`
  try {
    const { GET } = await import('./route'), { GET: whole } = await import('../route')
    const r = await GET()
    assert.deepEqual([r.status, await r.json()], [200, { ok: true }])
    assert.equal((await whole()).status, 503)
  } finally { await sql`DELETE FROM jobs WHERE id = ${j.id}`; await sql.end() }
})
