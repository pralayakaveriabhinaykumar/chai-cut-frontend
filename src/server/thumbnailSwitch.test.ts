import { test, after } from 'node:test'
import assert from 'node:assert/strict'

// THUMBNAILS=off, and the row `thumbnail` in `switches`. Needs a local Postgres with the site's tables
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local DATABASE_URL' }
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
after(async () => { await (await import('@/lib/db')).default.end({ timeout: 1 }) })
const env = (v?: string) => { if (v === undefined) delete process.env.THUMBNAILS; else process.env.THUMBNAILS = v }
const off = (e: { status?: number; code?: string; expose?: boolean }) => e.status === 503 && e.code === 'off' && e.expose === true

test('off in the env or in the table: every thumbnail call is refused and nothing is queued; not set: as today', opts, async () => {
  const sql = (await import('@/lib/db')).default, s = await import('./switches'), t = await import('./services/thumbnails')
  await s.switches(); await sql`DELETE FROM switches`
  const [u] = await sql`INSERT INTO users (email, plan) VALUES (${`th-${crypto.randomUUID()}@example.test`}, 'creator') RETURNING id`
  const [v] = await sql`INSERT INTO videos (user_id, source_type, status, storage_path, duration_ms) VALUES (${u.id}, 'upload', 'ready', 'raw/x/v.mp4', 60000) RETURNING id`
  const [c] = await sql`INSERT INTO clips (video_id, start_ms, end_ms, status) VALUES (${v.id}, 0, 30000, 'draft') RETURNING id`
  const words = { key: 'hello' }, calls: [string, () => Promise<unknown>][] = [
    ['make', () => t.makeThumbnails(u.id, [c.id], false, words)], ['read', () => t.getThumbnails(u.id, [c.id])],
    ['language', () => t.setThumbnailLang(u.id, c.id, 'english')], ['keep', () => t.saveThumbnail(u.id, c.id, {})],
    ['downloaded', () => t.coverDownloaded(u.id, c.id, 1)], ['photo', () => t.addThumbnailPhoto(u.id, c.id, 'image/png', new ArrayBuffer(8))],
  ]
  const allRefused = async () => { for (const [name, f] of calls) await assert.rejects(f(), off, name); assert.equal((await sql`SELECT 1 FROM jobs WHERE type = 'thumbnail'`).length, 0) }
  for (const v of ['off', ' OFF ']) { env(v); s.forgetSwitches(); assert.equal(await s.thumbnailsOn(), false); await allRefused() }
  env(); s.forgetSwitches()
  await sql`INSERT INTO switches (name, off) VALUES ('thumbnail', true)`; assert.equal(await s.thumbnailsOn(), false); await allRefused()
  await sql`UPDATE switches SET off = false`
  for (const v of [undefined, 'on', '']) { env(v); s.forgetSwitches(); assert.equal(await s.thumbnailsOn(), true); assert.equal((await s.switches()).off.thumbnail, undefined) }
  env(); await t.makeThumbnails(u.id, [c.id], false, words)
  assert.equal((await sql`SELECT 1 FROM jobs WHERE type = 'thumbnail'`).length, 1)
  await sql`DELETE FROM jobs WHERE type = 'thumbnail'`; await sql`DELETE FROM users WHERE id = ${u.id}`
})
test('the env says off even when the database can not be read', opts, async () => {
  const sql = (await import('@/lib/db')).default, s = await import('./switches')
  await sql`ALTER TABLE switches RENAME TO switches_away`
  try { env('off'); s.forgetSwitches(); assert.equal(await s.thumbnailsOn(), false); env(); s.forgetSwitches(); assert.equal(await s.thumbnailsOn(), true) }
  finally { await sql`ALTER TABLE switches_away RENAME TO switches` }
})
