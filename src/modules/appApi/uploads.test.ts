import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { NextRequest } from 'next/server'

// Uploading from the phone (uploads.ts, /api/app/v1/uploads/*). The part maths runs anywhere; the real thing needs QA's
// database AND storage (it uploads a small file to R2 and makes a video):
//   DATABASE_URL=… AUTH_SECRET=… R2_*=… npx tsx --test src/modules/appApi/uploads.test.ts
const HAS_ALL = !!process.env.DATABASE_URL && !!process.env.AUTH_SECRET && !!process.env.R2_ENDPOINT
const live = { skip: HAS_ALL ? false : 'DATABASE_URL / AUTH_SECRET / R2 not set' }

test('parts are 16 MB, bigger only past 10,000 parts; keys must be the account’s own', async () => {
  const { partSizeFor, ownKey } = await import('./uploads')
  const MB = 1024 * 1024, GB = 1024 * MB
  assert.equal(partSizeFor(10 * MB), 16 * MB)
  assert.equal(partSizeFor(75 * GB), 16 * MB)
  assert.ok(partSizeFor(300 * GB) * 10_000 >= 300 * GB)
  assert.equal(ownKey('u1', 'raw/u1/123-ab.mp4'), true)
  assert.equal(ownKey('u1', 'raw/u2/123-ab.mp4'), false)
  assert.equal(ownKey('u1', 'raw/u1/../u2/x.mp4'), false)
})

const BASE = 'http://localhost/api/app/v1'
const post = (path: string, body: unknown, token: string) => new NextRequest(`${BASE}/${path}`, {
  method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
})
const ids: string[] = []
let planned = '', unplanned = '', tPlan = '', tNone = ''

before(async () => {
  if (!HAS_ALL) return
  const sql = (await import('@/lib/db')).default
  const { issueSession } = await import('./tokens')
  const { grant } = await import('@/server/services/credits')
  const mk = async (tag: string) => {
    const [u] = await sql`INSERT INTO users (email, "emailVerified") VALUES (${`app-upload-${tag}-${Date.now()}@example.com`}, now()) RETURNING id`
    ids.push(u.id as string); return u.id as string
  }
  planned = await mk('pro'); unplanned = await mk('none')
  // (as Shortcut's admin gives a plan: Shortcut-Admin-f's admin_plan_grants, givenPlan.ts)
  await sql`INSERT INTO admin_plan_grants (user_id, plan, granted_by, reason) VALUES (${planned}, 'creator', 'app-upload-test', 'test')`
  await grant(planned, { kind: 'plan', amount: 500, expiresAt: null, sourceRef: `app-upload-test:${planned}` })
  tPlan = (await issueSession(planned)).accessToken
  tNone = (await issueSession(unplanned)).accessToken
})

after(async () => {
  if (!HAS_ALL) return
  const sql = (await import('@/lib/db')).default
  const { deleteVideos } = await import('@/server/services/videos')
  for (const id of ids) {
    const vids = await sql<{ id: string }[]>`SELECT id FROM videos WHERE user_id = ${id}`
    if (vids.length) await deleteVideos(id, vids.map(v => v.id)).catch(() => {})
    await sql`DELETE FROM admin_plan_grants WHERE user_id = ${id}`
    await sql`DELETE FROM users WHERE id = ${id}`
  }
  await sql.end({ timeout: 2 })
})

async function answer(res: Response, schema: { parse: (x: unknown) => unknown }, status = 200) {
  const b = await res.json()
  assert.equal(res.status, status, JSON.stringify(b))
  schema.parse(b)
  return b
}

test('no plan: the price says it can’t upload, and starting is refused — in plain words, nothing sold', live, async () => {
  const { CONTRACT, AppError } = await import('./contract')
  const price = (await import('@/app/api/app/v1/uploads/price/route')).POST
  const start = (await import('@/app/api/app/v1/uploads/start/route')).POST
  const p = await answer(await price(post('uploads/price', { size: 10_000_000, durationMs: 60_000 }, tNone)), CONTRACT['uploads/price'].POST)
  if (p.on) assert.equal(p.canUpload, false)
  const refused = await answer(await start(post('uploads/start', { name: 'a.mp4', size: 10_000_000, type: 'video/mp4', durationMs: 60_000 }, tNone)), AppError, 403)
  assert.ok(refused.error.length > 0)
  assert.doesNotMatch(refused.error, /trial pack|choose a plan|upgrade|top up|₹/i, refused.error)
})

test('a whole upload: price → start → part straight to storage → finish → the video is there → delete', live, async () => {
  const { CONTRACT } = await import('./contract')
  const r = (p: string) => import(`@/app/api/app/v1/${p}/route`)
  const size = 512 * 1024
  const bytes = crypto.randomBytes(size)
  const p = await answer(await (await r('uploads/price')).POST(post('uploads/price', { size, durationMs: 60_000 }, tPlan)), CONTRACT['uploads/price'].POST)
  assert.equal(p.canUpload, true, p.reason ?? '')
  const s = await answer(await (await r('uploads/start')).POST(post('uploads/start', { name: 'phone take.mp4', size, type: 'video/mp4', durationMs: 60_000 }, tPlan)), CONTRACT['uploads/start'].POST)
  assert.equal(s.partCount, 1)
  assert.match(s.key, new RegExp(`^raw/${planned}/`))
  const u = await answer(await (await r('uploads/parts')).POST(post('uploads/parts', { key: s.key, uploadId: s.uploadId, partNumbers: [1] }, tPlan)), CONTRACT['uploads/parts'].POST)
  const put = await fetch(u.urls['1'], { method: 'PUT', body: bytes })
  assert.equal(put.status, 200)
  const etag = put.headers.get('etag')!
  assert.ok(etag)
  const f = await answer(await (await r('uploads/finish')).POST(post('uploads/finish', { key: s.key, uploadId: s.uploadId, parts: [{ partNumber: 1, etag }], title: 'phone take', durationMs: 60_000 }, tPlan)), CONTRACT['uploads/finish'].POST)
  assert.equal(f.video.title, 'phone take')
  const list = await answer(await (await r('videos')).GET(new NextRequest(`${BASE}/videos`, { headers: { authorization: `Bearer ${tPlan}` } })), CONTRACT.videos.GET)
  assert.ok(list.videos.some((v: { id: string }) => v.id === f.video.id))
  const del = (await r('videos/[videoId]')).DELETE
  await answer(await del(new NextRequest(`${BASE}/videos/${f.video.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${tPlan}` } }), { params: Promise.resolve({ videoId: f.video.id }) }), CONTRACT['videos/[videoId]'].DELETE)
})

test('finishing with a part missing is refused; someone else’s upload key is refused; abort works', live, async () => {
  const { CONTRACT, AppError } = await import('./contract')
  const r = (p: string) => import(`@/app/api/app/v1/${p}/route`)
  const s = await answer(await (await r('uploads/start')).POST(post('uploads/start', { name: 'big.mp4', size: 40 * 1024 * 1024, type: 'video/mp4' }, tPlan)), CONTRACT['uploads/start'].POST)
  assert.equal(s.partCount, 3)
  const missing = await answer(await (await r('uploads/finish')).POST(post('uploads/finish', { key: s.key, uploadId: s.uploadId, parts: [{ partNumber: 1, etag: '"x"' }, { partNumber: 3, etag: '"y"' }] }, tPlan)), AppError, 400)
  assert.equal(missing.code, 'parts_missing')
  const other = await answer(await (await r('uploads/parts')).POST(post('uploads/parts', { key: s.key.replace(planned, unplanned), uploadId: s.uploadId, partNumbers: [1] }, tPlan)), AppError, 403)
  assert.equal(other.code, 'forbidden')
  await answer(await (await r('uploads/abort')).POST(post('uploads/abort', { key: s.key, uploadId: s.uploadId }, tPlan)), CONTRACT['uploads/abort'].POST)
})
