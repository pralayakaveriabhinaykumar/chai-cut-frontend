import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import sql from '@/lib/db'
import { CONTRACT } from '@/modules/appApi/contract'
import { forgetSwitches, mustBeOn, switches } from './switches'
process.env.PRO_EDIT_USERS = 'all'

// Needs a local Postgres: DATABASE_URL=postgresql://postgres@127.0.0.1:5439/x DB_SSL=off
const db = { skip: /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') ? false : 'needs a local database' }
after(() => sql.end({ timeout: 1 }))
const off = (e: { status?: number; code?: string }) => e.status === 503 && e.code === 'off'

test('a feature turned off is refused before any work, by the website and the app; on again, it works', db, async () => {
  await switches()
  await sql`DELETE FROM switches`; await sql`DELETE FROM app_versions`
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${`sw-${crypto.randomUUID()}@example.test`}, 'creator') RETURNING id`
  const [v] = await sql`INSERT INTO videos (user_id, source_type, status, storage_path, duration_ms) VALUES (${u.id}, 'upload', 'ready', 'raw/x/v.mp4', 60000) RETURNING id`
  const [c] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, start_ms, end_ms, status) VALUES (${v.id as string}, 0, 30000, 'draft') RETURNING id`
  await sql`INSERT INTO switches (name, off, message) VALUES ('link_import', true, NULL), ('export', true, 'Back at 6.'), ('captions', false, NULL), ('unknown', true, NULL)`
  // (Sub-edit read on the person's own device is charged too, and a Pro edit waiting for its answers is the big one)
  await sql`INSERT INTO switches (name, off) VALUES ('subedit', true), ('pro_edit', true)`
  await sql`INSERT INTO app_versions (platform, min_version, update_url) VALUES ('ios', '1.1.0', 'https://example.com')`
  const { ingestLink, signUploadRequest } = await import('./services/ingest')
  const { queueRender } = await import('./services/export')
  // (kept for a moment: nothing has changed yet)
  await mustBeOn('export')
  forgetSwitches()
  await assert.rejects(ingestLink('u', 'https://drive.google.com/file/d/x/view'), off)
  await assert.rejects(queueRender(u.id, c.id), (e: Error) => off(e as never) && e.message === 'Back at 6.')
  await assert.rejects(signUploadRequest('u', { method: 'POST', key: '' } as never), (e: { status?: number }) => e.status !== 503)

  const reading = await import('./services/deviceReading')
  await assert.rejects(reading.mayRead(u.id, c.id, true), off)
  await assert.rejects(reading.keepDeviceReading(u.id, c.id, {}, true), off)
  await assert.rejects((await import('./services/subjects')).trackSubjects(u.id, c.id, {}), off)
  const was = [process.env.PRO_EDIT, process.env.PRO_READ_AHEAD]
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS pro_edit_briefs (edit_id UUID PRIMARY KEY, user_id UUID, status TEXT, round INT, brief JSONB, answers JSONB, start JSONB, answered_at TIMESTAMPTZ)`)
  const edit = crypto.randomUUID()
  process.env.PRO_EDIT = 'on'
  try {
    await sql`INSERT INTO pro_edit_briefs (edit_id, user_id, status, brief, start) VALUES (${edit}, ${u.id}, 'ready', '{"questions": []}', '{}')`
    await assert.rejects((await import('./services/proEditChat')).answerBrief(u.id, edit, {}), off)
  } finally { await sql`DELETE FROM pro_edit_briefs WHERE edit_id = ${edit}`; for (const [i, k] of ['PRO_EDIT', 'PRO_READ_AHEAD'].entries()) if (was[i] === undefined) delete process.env[k]; else process.env[k] = was[i] }

  const { GET } = await import('@/app/api/app/v1/config/route')
  const ask = async (p: string) => CONTRACT.config.GET.parse(await (await GET(new NextRequest(`http://x/api/app/v1/config?platform=${p}`))).json())
  const ios = await ask('ios')
  assert.deepEqual([Object.keys(ios.off).sort(), ios.minAppVersion, ios.updateUrl], [['export', 'link_import', 'pro_edit', 'subedit'], '1.1.0', 'https://example.com'])
  assert.equal((await ask('android')).minAppVersion, '1.0.0')

  await sql`UPDATE switches SET off = false`
  forgetSwitches()
  await mustBeOn('export')
  await sql`DELETE FROM users WHERE id = ${u.id}`
})

test('the database not answering turns nothing off', db, async () => {
  forgetSwitches()
  await sql`ALTER TABLE switches RENAME TO switches_away`
  try { await mustBeOn('upload') } finally { await sql`ALTER TABLE switches_away RENAME TO switches` }
})

test('the table locked for minutes: one connection waits for it, the rest of the site goes on', db, async () => {
  const other = (await import('postgres')).default(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })
  const real = Date.now
  try {
    await other`BEGIN`; await other`LOCK TABLE switches`
    forgetSwitches()
    for (let i = 1; i <= 5; i++) { Date.now = () => real() + i * 20_000; await mustBeOn('upload') }
    const [{ n }] = await other`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
    assert.equal(n, 1)
  } finally { Date.now = real; await other`ROLLBACK`; await other.end() }
})
