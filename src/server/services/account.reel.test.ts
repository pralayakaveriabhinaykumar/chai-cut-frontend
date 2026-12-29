import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'

// "Use template" (spec 014), Task 1: deleting an account removes that person's reels (files and rows) and nobody
// else's. Real Postgres (local only) and a fake storage server on 127.0.0.1:
//   DB_SSL=off DATABASE_URL=postgresql://postgres:local@127.0.0.1:5433/shortcut_local npx tsx --test src/server/services/account.reel.test.ts
// Only its own rows: @example.test users made here (the one left standing is removed at the end).
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let sql: typeof import('@/lib/db').default
let account: typeof import('./account')
let r2: FakeR2
const users: string[] = []

async function user() {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${`reel-account-${randomUUID()}@example.test`}, 'starter') RETURNING id`
  users.push(u.id)
  return u.id
}

before(async () => {
  if (!HAS_DB) return
  assert.match(process.env.DATABASE_URL!, /127\.0\.0\.1|localhost/, 'only on a local database')
  r2 = await startFakeR2()
  useLocalTestSettings(r2)
  sql = (await import('@/lib/db')).default
  account = await import('./account')
})
after(async () => {
  if (!HAS_DB) return
  await sql`DELETE FROM users WHERE id = ANY(${users})`
  await sql.end({ timeout: 5 })
  await r2.close()
})

test('deleting an account removes its reels and their templates, and leaves everyone else\'s', opts, async () => {
  const gone = await user(), stays = await user()
  // (stays's id is never a prefix trick of gone's: the folder ends with "/")
  const mine = [`template-reels/${gone}/1-aaaaaaaa.mp4`, `template-reels/${gone}/2-bbbbbbbb.mov`]
  const theirs = [`template-reels/${stays}/1-cccccccc.mp4`, `template-reels/${gone}x/1-dddddddd.mp4`]
  const shared = ['templates/icons/hook-v1.png'] // the Templates tool's icons: never a user's
  for (const k of [...mine, ...theirs, ...shared]) r2.put(k)
  await sql`INSERT INTO reel_templates (user_id, source_key) VALUES (${gone}, ${mine[0]}), (${stays}, ${theirs[0]})`

  await account.purgeAccount(gone)

  for (const k of mine) assert.equal(r2.files.has(k), false, `${k} deleted`)
  for (const k of [...theirs, ...shared]) assert.equal(r2.files.has(k), true, `${k} kept`)
  assert.equal((await sql`SELECT 1 FROM users WHERE id = ${gone}`).length, 0)
  assert.equal((await sql`SELECT 1 FROM reel_templates WHERE user_id = ${gone}`).length, 0, 'its templates go with it')
  assert.equal((await sql`SELECT 1 FROM reel_templates WHERE user_id = ${stays}`).length, 1, 'the other person\'s template stays')
  assert.deepEqual(r2.unknown, [])
})

test('an account with no reels is deleted as before', opts, async () => {
  const u = await user()
  r2.put(`overlays/${u}/logo.png`)
  await account.purgeAccount(u)
  assert.equal(r2.files.has(`overlays/${u}/logo.png`), false)
  assert.equal((await sql`SELECT 1 FROM users WHERE id = ${u}`).length, 0)
})
