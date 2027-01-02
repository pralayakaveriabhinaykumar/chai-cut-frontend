import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
process.env.PRO_EDIT_USERS = 'all'

// Up to 60 clips for any Pro edit (CLIPS_60, off). The chat's own tests want a throwaway Postgres, as voiceoverUpload.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
let pro: typeof import('./proEdit'), chat: typeof import('./proEditChat'), sql: typeof import('@/lib/db').default
const set = (v: Record<string, string>) => { for (const k of ['PRO_EDIT', 'PRO_BRIEF', 'VOICEOVER', 'CLIPS_60']) delete process.env[k]; Object.assign(process.env, v) }
const U = '00000000-0000-0000-0000-0000000000a1', V = Array.from({ length: 70 }, (_, i) => `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`)
before(async () => {
  pro = await import('./proEdit'); chat = await import('./proEditChat')
  if (!LOCAL) return
  sql = (await import('@/lib/db')).default
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY, user_id uuid, title text, status text, duration_ms int, role text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcript_words (transcript_id uuid, word text)`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, error text, result jsonb, created_at timestamptz DEFAULT now())`
  await sql`INSERT INTO users VALUES (${U})`
  for (const v of V) { await sql`INSERT INTO videos (id, user_id, title, status) VALUES (${v}, ${U}, 'x', 'ready')`; const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${v}, 'te') RETURNING id`; await sql`INSERT INTO transcript_words SELECT ${t.id}::uuid, 'w' FROM generate_series(1, 6)` }
})
after(async () => { const db = (await import('@/lib/db')).default; await db.end({ timeout: 2 }) })
const payload = async (n: number, f: () => Promise<unknown>) => { await sql`DELETE FROM jobs`; await sql`DELETE FROM pro_edit_jobs`; await f(); const [j] = await sql`SELECT payload FROM jobs WHERE type = 'pro_edit'`; return (j.payload as { video_ids: string[] }).video_ids }

test('the switch: with Pro edit on, no brief or voiceover needed', () => {
  set({ CLIPS_60: 'on' }); assert.deepEqual([pro.clips60On(), pro.mostTakes()], [false, 12])
  set({ PRO_EDIT: 'on' }); assert.deepEqual([pro.clips60On(), pro.mostTakes()], [false, 12])
  set({ PRO_EDIT: 'on', CLIPS_60: 'on' }); assert.deepEqual([pro.clips60On(), pro.mostTakes()], [true, 60])
  assert.equal(pro.overTakes(60), null); assert.equal(pro.overTakes(64), 'One edit takes up to 60 clips and you added 64. Take 4 out and send again.')
})
test('a worker that has not got it: how many were looked at is said here, and never twice', () => {
  set({ PRO_EDIT: 'on', CLIPS_60: 'on' })
  assert.equal(chat.notTaken(60, { reply: 'x' }), 'You sent 60 clips and this edit looked at the first 12: 48 were left out.')
  for (const r of [{ clips_taken: 60 }, { clips_not_taken: 48 }, { montage: { taken: 60 } }, { voiceover: { taken: 60 } }]) assert.equal(chat.notTaken(60, r), null)
  assert.equal(chat.notTaken(12, {}), null)
  set({ PRO_EDIT: 'on' }); assert.equal(chat.notTaken(60, {}), null)
})
test('sixty clips go to the worker in their order, from the chat and from the project page; sixty-one are refused with a sentence', opts, async () => {
  set({ PRO_EDIT: 'on', CLIPS_60: 'on' })
  const back = V.slice(0, 60).reverse()
  assert.deepEqual(await payload(60, () => chat.startChat(U, back, '')), back)
  assert.deepEqual(await payload(60, () => pro.startProEdit(U, back[0], '', back.slice(1))), back)
  await assert.rejects(chat.startChat(U, V.slice(0, 61), ''), (e: Error & { status?: number }) => e.status === 400 && /up to 60 clips and you added 61\. Take 1 out/.test(e.message))
  await assert.rejects(pro.startProEdit(U, V[0], '', V.slice(1, 61)), (e: Error & { status?: number }) => e.status === 400 && /you added 61/.test(e.message))
  assert.deepEqual((await chat.listChats(U)).clips, { most: 60 })
})
test('switched off: the first twelve, as it was, and nothing new in the list', opts, async () => {
  set({ PRO_EDIT: 'on' })
  assert.deepEqual(await payload(20, () => chat.startChat(U, V.slice(0, 20), '')), V.slice(0, 12))
  assert.deepEqual(await payload(20, () => pro.startProEdit(U, V[0], '', V.slice(1, 20))), V.slice(0, 12))
  const l = await chat.listChats(U); assert.ok(!('clips' in l)); assert.equal(l.videos.length, 40)
})
