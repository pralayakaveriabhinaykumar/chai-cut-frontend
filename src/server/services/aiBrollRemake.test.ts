import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// Make again costs us a picture: only for those AI B-roll is on for, and the daily number holds however many are pressed at once.
//   DATABASE_URL=<local> DB_SSL=off npx tsx --test src/server/services/aiBrollRemake.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? ''), db = { skip: LOCAL ? false : 'needs a local DATABASE_URL' }
let sql: typeof import('@/lib/db').default, A: typeof import('./aiBrollActions')
let user = '', clip = ''
const email = `remake-${crypto.randomUUID()}@x.test`, shot = { said: 'I was alone at night', length_ms: 2500 }
const made = async () => (await sql`SELECT 1 FROM jobs WHERE type = 'ai_broll_shot' AND payload->>'user_id' = ${user}`).length
const press = (part: string, kind: 'remake' | 'chat' = 'remake') => A.startRemake(user, clip, part, shot, 'older', kind)
const status = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' ? 200 : (r.reason as { status?: number }).status)

before(async () => {
  if (!LOCAL) return
  sql = (await import('@/lib/db')).default; A = await import('./aiBrollActions')
  await sql`CREATE TABLE IF NOT EXISTS ai_broll_remakes (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), clip_id UUID, user_id UUID, part_id TEXT, shot JSONB, note TEXT, kind TEXT NOT NULL DEFAULT 'remake', status TEXT NOT NULL DEFAULT 'queued', video_id UUID, prompt TEXT, user_message TEXT, result JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`
  await sql`ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_type_check`
  user = (await sql`INSERT INTO users (email, "emailVerified") VALUES (${email}, now()) RETURNING id`)[0].id
  const [v] = await sql`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms) VALUES (${user}, 'upload', 'raw/a.mp4', 'ready', 600000) RETURNING id`
  clip = (await sql`INSERT INTO clips (video_id, start_ms, end_ms, status) VALUES (${v.id}, 10000, 40000, 'done') RETURNING id`)[0].id
})
beforeEach(async () => {
  process.env.NEXT_PUBLIC_AI_BROLL = 'on'; process.env.AI_BROLL_CHAT = 'on'; delete process.env.AI_BROLL_USERS
  if (!LOCAL) return
  await sql`DELETE FROM ai_broll_remakes WHERE user_id = ${user}`; await sql`DELETE FROM jobs WHERE payload->>'user_id' = ${user}`
})
after(async () => { if (!LOCAL) return; await sql`DELETE FROM jobs WHERE payload->>'user_id' = ${user}`; await sql`DELETE FROM users WHERE id = ${user}`; await sql.end({ timeout: 2 }) })

test('AI B-roll off, or on for others only: no picture, by either button', db, async () => {
  for (const [on, users] of [[undefined, undefined], ['off', undefined], ['on', 'someone@else.test']] as const) {
    if (on === undefined) delete process.env.NEXT_PUBLIC_AI_BROLL; else process.env.NEXT_PUBLIC_AI_BROLL = on
    if (users) process.env.AI_BROLL_USERS = users
    for (const kind of ['remake', 'chat'] as const) await assert.rejects(press('p', kind), (e: { status?: number }) => e.status === 404)
  }
  assert.equal(await made(), 0)
  process.env.AI_BROLL_USERS = email.toUpperCase()
  await press('p'); assert.equal(await made(), 1)
})

test('60 presses at the same moment on 60 shots: 20 pictures, the rest are told to come back tomorrow', db, async () => {
  const s = (await Promise.allSettled(Array.from({ length: 60 }, (_, i) => press(`p${i}`)))).map(status)
  assert.deepEqual([s.filter(x => x === 200).length, s.filter(x => x === 429).length, await made()], [A.REMAKES_A_DAY, 60 - A.REMAKES_A_DAY, A.REMAKES_A_DAY])
})

test('the same shot pressed many times at once: one picture', db, async () => {
  const s = (await Promise.allSettled(Array.from({ length: 15 }, () => press('same')))).map(status)
  assert.deepEqual([s.filter(x => x === 200).length, s.filter(x => x === 409).length, await made()], [1, 14, 1])
})

test('changes by typing: 10 a minute, also at once', db, async () => {
  const s = (await Promise.allSettled(Array.from({ length: 18 }, (_, i) => press(`c${i}`, 'chat')))).map(status)
  assert.deepEqual([s.filter(x => x === 200).length, s.filter(x => x === 429).length], [A.CHATS_A_MINUTE, 18 - A.CHATS_A_MINUTE])
})
