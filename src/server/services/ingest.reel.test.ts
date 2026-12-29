import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'

// "Use template" (spec 014), Task 1: a reel upload is signed into its own folder and never becomes a video, and normal
// and B-roll uploads behave as before. Real Postgres (local only) and a fake storage server on 127.0.0.1:
//   DB_SSL=off DATABASE_URL=postgresql://postgres:local@127.0.0.1:5433/shortcut_local npx tsx --test src/server/services/ingest.reel.test.ts
// Only its own rows: @example.test users made here (their videos, readings and reels go with them), and their jobs.
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let sql: typeof import('@/lib/db').default
let ingest: typeof import('./ingest')
let r2: FakeR2
const users: string[] = []
const MB = 1024 * 1024

async function user(plan = 'starter') {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${`reel-ingest-${randomUUID()}@example.test`}, ${plan}) RETURNING id`
  users.push(u.id)
  return u.id
}
const reel = (name = 'reel.mp4', size = 5 * MB, type = 'video/mp4') => ({ name, size, type })
const status = (n: number) => (e: { status?: number }) => { assert.equal(e.status, n, String(e)); return true }
/** The key a signed URL is for (path style: /bucket/key) */
const keyIn = (url: string) => decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/'))
const videosAt = (key: string) => sql`SELECT id FROM videos WHERE storage_path = ${key}`

before(async () => {
  if (!HAS_DB) return
  assert.match(process.env.DATABASE_URL!, /127\.0\.0\.1|localhost/, 'only on a local database')
  r2 = await startFakeR2()
  useLocalTestSettings(r2)
  process.env.REEL_TEMPLATES = 'on'
  process.env.CREDITS_MODE = 'off' // (the plan checks still run; credits are another suite's)
  sql = (await import('@/lib/db')).default
  ingest = await import('./ingest')
})
after(async () => {
  if (!HAS_DB) return
  // jobs have no link to the user: removed by this test's videos
  await sql`DELETE FROM jobs WHERE payload->>'video_id' IN (SELECT id::text FROM videos WHERE user_id = ANY(${users}))`
  await sql`DELETE FROM users WHERE id = ANY(${users})` // (videos, readings, reel_templates: ON DELETE CASCADE)
  await sql.end({ timeout: 5 })
  await r2.close()
})

test('with the switch off, a reel upload is not there at all (404)', opts, async () => {
  const u = await user()
  process.env.REEL_TEMPLATES = 'off'
  try {
    await assert.rejects(ingest.signUploadRequest(u, { method: 'POST', key: '', file: reel(), template: true }), status(404))
    // (the same when the switch isn't set)
    delete process.env.REEL_TEMPLATES
    await assert.rejects(ingest.signUploadRequest(u, { method: 'PUT', key: '', file: reel(), template: true }), status(404))
  } finally { process.env.REEL_TEMPLATES = 'on' }
})

test('a reel over 200 MB is refused as too big (413), one of 200 MB is taken', opts, async () => {
  const u = await user()
  await assert.rejects(ingest.signUploadRequest(u, { method: 'POST', key: '', file: reel('big.mp4', 200 * MB + 1), template: true }),
    (e: { status?: number; message: string }) => e.status === 413 && /over 200 MB/.test(e.message))
  const ok = await ingest.signUploadRequest(u, { method: 'POST', key: '', file: reel('big.mp4', 200 * MB), template: true })
  assert.ok('key' in ok && ok.key?.startsWith(`template-reels/${u}/`))
})

test('a reel longer than 3 minutes, or a file that is not a video, is refused (415) with what to do', opts, async () => {
  const u = await user()
  await assert.rejects(ingest.signUploadRequest(u, { method: 'POST', key: '', file: { ...reel(), duration_ms: 181_000 }, template: true }),
    (e: { status?: number; message: string }) => e.status === 415 && /longer than 3 minutes/.test(e.message))
  await assert.rejects(ingest.signUploadRequest(u, { method: 'POST', key: '', file: reel('photo.jpg', 2 * MB, 'image/jpeg'), template: true }),
    (e: { status?: number; message: string }) => e.status === 415 && /pick/i.test(e.message))
  await assert.rejects(ingest.signUploadRequest(u, { method: 'POST', key: '', file: reel('', 0), template: true }), status(400))
})

test('a reel is stored in template-reels/<user id>/, never raw/, and skips the plan checks of a video', opts, async () => {
  // (no plan: a normal upload is refused, a reel is not: it is not one of the user's videos)
  const u = await user('free')
  await assert.rejects(ingest.signUploadRequest(u, { method: 'POST', key: '', file: reel('x.mp4', 5 * MB) }))
  for (const method of ['POST', 'PUT'] as const) {
    const r = await ingest.signUploadRequest(u, { method, key: '', file: reel('My Reel.MOV', 5 * MB, 'video/quicktime'), template: true })
    assert.ok('url' in r && r.key)
    assert.match(r.key!, new RegExp(`^template-reels/${u}/\\d+-[0-9a-f]{8}\\.mov$`))
    assert.equal(keyIn(r.url), r.key, 'the signed URL is for that key')
    assert.equal(new URL(r.url).origin, r2.url)
    if (method === 'POST') assert.ok(new URL(r.url).searchParams.has('uploads'), 'a multipart start')
  }
})

test('the later parts of a reel upload are signed for its owner only', opts, async () => {
  const a = await user(), b = await user()
  const { key } = await ingest.signUploadRequest(a, { method: 'POST', key: '', file: reel(), template: true }) as { key: string }
  const part = await ingest.signUploadRequest(a, { method: 'PUT', key, uploadId: 'up1', partNumber: 1 })
  assert.equal(keyIn((part as { url: string }).url), key)
  const batch = await ingest.signUploadRequest(a, { method: 'PUT', key, uploadId: 'up1', partNumbers: [1, 2, 3] }) as { urls: Record<string, string> }
  assert.deepEqual(Object.keys(batch.urls), ['1', '2', '3'])
  for (const r of [
    { method: 'PUT', key, uploadId: 'up1', partNumber: 1 }, { method: 'PUT', key, uploadId: 'up1', partNumbers: [1] },
    { method: 'GET', key, uploadId: 'up1' }, { method: 'POST', key, uploadId: 'up1' }, { method: 'DELETE', key, uploadId: 'up1' },
    { method: 'DELETE', key },
  ] as const) await assert.rejects(ingest.signUploadRequest(b, r as never), status(403))
  // keys that only look like someone's
  for (const k of [`template-reels/${a}/../${b}/x.mp4`, `template-reels/${a.slice(0, -1)}/x.mp4`, `templates/icons/a-v1.png`, `overlays/${a}/x.png`])
    await assert.rejects(ingest.signUploadRequest(a, { method: 'DELETE', key: k }), status(403))
})

test('a reel a template still needs cannot be deleted (409); one no template needs can', opts, async () => {
  const u = await user()
  const used = `template-reels/${u}/1-aaaaaaaa.mp4`, free = `template-reels/${u}/2-bbbbbbbb.mp4`
  await sql`INSERT INTO reel_templates (user_id, source_key) VALUES (${u}, ${used})`
  await assert.rejects(ingest.signUploadRequest(u, { method: 'DELETE', key: used }),
    (e: { status?: number; message: string }) => e.status === 409 && /delete the template instead/.test(e.message))
  const r = await ingest.signUploadRequest(u, { method: 'DELETE', key: free }) as { url: string }
  assert.equal(keyIn(r.url), free)
  // (stopping an unfinished multipart reel upload is still allowed: the template row can't exist before the upload ends)
  await ingest.signUploadRequest(u, { method: 'DELETE', key: used, uploadId: 'up1' })
})

test('a finished reel upload can never be made into a video', opts, async () => {
  const u = await user()
  const key = `template-reels/${u}/1-cccccccc.mp4`
  r2.put(key, 5 * MB)
  await assert.rejects(ingest.completeUpload(u, key, 20_000, 'reel'), status(403))
  await assert.rejects(ingest.completeUpload(u, key, 20_000, 'reel', true), status(403))
  assert.equal((await videosAt(key)).length, 0)
})

test('normal uploads are as before: raw/<user id>/, the plan checks, then a video and its job', opts, async () => {
  const u = await user()
  // a "template" flag that isn't exactly true changes nothing
  for (const template of [undefined, false, 'yes' as never]) {
    const r = await ingest.signUploadRequest(u, { method: 'POST', key: '', file: { name: 'Talk.mp4', size: 50 * MB, type: 'video/mp4', duration_ms: 60_000 }, template }) as { key: string; url: string }
    assert.match(r.key, new RegExp(`^raw/${u}/\\d+-[0-9a-f]{8}\\.mp4$`))
    assert.equal(keyIn(r.url), r.key)
  }
  // too big for the plan: refused as before (403), whatever the reel limit is
  await assert.rejects(ingest.signUploadRequest(u, { method: 'POST', key: '', file: { name: 'Huge.mp4', size: 1e13, type: 'video/mp4' } }), status(403))
  // not a video: the same message as before
  await assert.rejects(ingest.signUploadRequest(u, { method: 'POST', key: '', file: { name: 'a.jpg', size: MB, type: 'image/jpeg' } }), status(415))

  const { key } = await ingest.signUploadRequest(u, { method: 'POST', key: '', file: { name: 'Talk.mp4', size: 3 * MB, type: 'video/mp4' } }) as { key: string }
  const part = await ingest.signUploadRequest(u, { method: 'PUT', key, uploadId: 'u9', partNumber: 2 }) as { url: string }
  assert.equal(keyIn(part.url), key)
  r2.put(key, 3 * MB)
  const done = await ingest.completeUpload(u, key, 60_000, 'Talk')
  const [v] = await sql<{ id: string; role: string; file_size: string; status: string }[]>`SELECT id, role, file_size, status FROM videos WHERE id = ${done.video_id}`
  assert.equal(v.role, 'project'); assert.equal(Number(v.file_size), 3 * MB); assert.equal(v.status, 'ready')
  assert.equal((await sql`SELECT 1 FROM jobs WHERE type = 'transcribe' AND payload->>'video_id' = ${v.id}`).length, 1)
  // asked again: the same video
  assert.equal((await ingest.completeUpload(u, key, 60_000, 'Talk')).video_id, v.id)
  // the file of a video: still can't be deleted from here
  await assert.rejects(ingest.signUploadRequest(u, { method: 'DELETE', key }), status(409))
  // and someone else can't make it theirs
  const other = await user()
  await assert.rejects(ingest.completeUpload(other, key, 60_000), status(403))
})

test('B-roll uploads are as before: raw/<user id>/, MP4/MOV/M4V/WebM only, saved as an asset', opts, async () => {
  const u = await user()
  const r = await ingest.signUploadRequest(u, { method: 'PUT', key: '', file: { name: 'shot.webm', size: 4 * MB, type: 'video/webm' }, asset: true }) as { key: string }
  assert.match(r.key, new RegExp(`^raw/${u}/\\d+-[0-9a-f]{8}\\.webm$`))
  await assert.rejects(ingest.signUploadRequest(u, { method: 'PUT', key: '', file: { name: 'shot.mkv', size: MB, type: 'video/x-matroska' }, asset: true }),
    (e: { status?: number; message: string }) => e.status === 415 && /B-roll must be/.test(e.message))
  r2.put(r.key, 4 * MB)
  const done = await ingest.completeUpload(u, r.key, 5_000, 'shot', true)
  const [v] = await sql<{ role: string }[]>`SELECT role FROM videos WHERE id = ${done.video_id}`
  assert.equal(v.role, 'asset')
})

test('the fake storage was only asked what it knows', opts, () => {
  assert.deepEqual(r2.unknown, [])
})
