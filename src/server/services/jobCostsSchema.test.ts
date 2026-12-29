import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { JOB_COSTS_DDL, makeJobCostsTables } from './jobCostsSchema'

// Spec 015 T100 (website side): the same job_costs / prices tables the worker makes (src/schema015/cost.ts there),
// add-only, so whichever side deploys first makes them.

test('only add-only statements: CREATE TABLE / INDEX IF NOT EXISTS, nothing dropped, renamed or changed', () => {
  assert.ok(JOB_COSTS_DDL.length >= 3)
  for (const q of JOB_COSTS_DDL) {
    assert.match(q, /^\s*CREATE (TABLE|INDEX) IF NOT EXISTS /, q)
    assert.doesNotMatch(q, /\b(DROP|RENAME|ALTER COLUMN|SET NOT NULL|TYPE)\b/i, q)
  }
})

test('the columns are the shared contract', () => {
  const t = JOB_COSTS_DDL.find(q => /TABLE IF NOT EXISTS job_costs/.test(q))!
  const cols = ['job_id uuid', 'video_id uuid', 'user_id uuid', 'feature text', 'modal_s real', 'gpu text', 'tokens_in int',
    'tokens_out int', 'model text', 'worker_s real', 'inr real', 'at timestamptz DEFAULT now()']
  for (const c of cols) assert.ok(t.replace(/\s+/g, ' ').includes(c), c)
  const p = JOB_COSTS_DDL.find(q => /TABLE IF NOT EXISTS prices/.test(q))!
  assert.match(p.replace(/\s+/g, ' '), /item text, unit text, inr real, from_date date, PRIMARY KEY \(item, from_date\)/)
})

test('runs every statement through the given connection, and a failure is reported, not swallowed', async () => {
  const seen: string[] = []
  const fake = { unsafe: async (q: string) => { seen.push(q); return [] } }
  await makeJobCostsTables(fake)
  assert.deepEqual(seen, JOB_COSTS_DDL)
  await assert.rejects(makeJobCostsTables({ unsafe: async () => { throw new Error('db down') } }), /db down/)
})

const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.COST_TEST_DATABASE_URL ?? '')
test('on a local throwaway database: made twice without an error', { skip: LOCAL ? false : 'needs COST_TEST_DATABASE_URL (local)' }, async () => {
  const postgres = (await import('postgres')).default
  const sql = postgres(process.env.COST_TEST_DATABASE_URL!, { onnotice: () => {} })
  after(() => sql.end({ timeout: 2 }))
  await makeJobCostsTables(sql)
  await makeJobCostsTables(sql)
  const cols = await sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'job_costs' ORDER BY ordinal_position`
  assert.deepEqual(cols.map(c => c.column_name), ['job_id', 'video_id', 'user_id', 'feature', 'modal_s', 'gpu', 'tokens_in', 'tokens_out', 'model', 'worker_s', 'inr', 'at'])
})
