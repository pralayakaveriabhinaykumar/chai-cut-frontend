import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// PRO_EDIT_MAX_MINUTES where an edit starts. Wants a throwaway Postgres, as clips60.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
process.env.PRO_EDIT_USERS = 'all'
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
let pro: typeof import('./proEdit'), chat: typeof import('./proEditChat'), sql: typeof import('@/lib/db').default
const set = (v: Record<string, string>) => { for (const k of ['PRO_EDIT', 'PRO_BRIEF', 'VOICEOVER', 'CLIPS_60', 'READ_AHEAD', 'PRO_EDIT_MAX_MINUTES']) delete process.env[k]; Object.assign(process.env, { PRO_EDIT: 'on', ...v }) }
const U = '00000000-0000-0000-0000-0000000000a1', id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const HOUR = id(1), SIX = id(2), FIVE = id(3), UNKNOWN = id(4), VOICE = id(5), SHORT = id(6), LONG_VOICE = id(7)
before(async () => {
  pro = await import('./proEdit'); chat = await import('./proEditChat')
  if (!LOCAL) return
  sql = (await import('@/lib/db')).default
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY, user_id uuid, title text, status text, duration_ms int, storage_path text, role text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcript_words (transcript_id uuid, word text)`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, error text, result jsonb, created_at timestamptz DEFAULT now())`
  await sql`INSERT INTO users VALUES (${U})`
  for (const [v, m, ext] of [[HOUR, 62, 'mp4'], [SIX, 6, 'mp4'], [FIVE, 5, 'mov'], [UNKNOWN, null, 'mkv'], [VOICE, 8, 'mp3'], [SHORT, 1, 'mp4'], [LONG_VOICE, 14, 'm4a']] as const) {
    await sql`INSERT INTO videos (id, user_id, title, status, duration_ms, storage_path) VALUES (${v}, ${U}, 'x', 'ready', ${m === null ? null : m * 60_000}, ${`raw/u/${v}.${ext}`})`
    const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${v}, 'te') RETURNING id`; await sql`INSERT INTO transcript_words SELECT ${t.id}::uuid, 'w' FROM generate_series(1, 6)`
  }
})
after(async () => { const db = (await import('@/lib/db')).default; await db.end({ timeout: 2 }) })
const clear = async () => { await sql`DELETE FROM jobs`; await sql`DELETE FROM pro_edit_jobs` }
const made = async () => (await sql`SELECT (SELECT count(*) FROM jobs)::int + (SELECT count(*) FROM pro_edit_jobs)::int AS n`)[0].n as number
const refused = async (f: () => Promise<unknown>, says: RegExp) => { await clear(); await assert.rejects(f(), (e: Error & { status?: number }) => e.status === 400 && says.test(e.message)); assert.equal(await made(), 0, 'nothing was queued') }
const goes = async (f: () => Promise<unknown>) => { await clear(); await f(); assert.equal((await sql`SELECT 1 FROM jobs WHERE type = 'pro_edit'`).length, 1) }

test('over the limit: refused from the chat and from the project page, before a word is read or a job made', opts, async () => {
  set({ PRO_EDIT_MAX_MINUTES: '10' })
  await sql`DELETE FROM transcript_words WHERE transcript_id IN (SELECT id FROM transcripts WHERE video_id = ${HOUR})`
  await refused(() => chat.startChat(U, [HOUR], ''), /^Your footage is 1 hour 2 minutes long and one Pro edit takes up to 10 minutes\. Use Make my clips first, then Pro edit the best clip\.$/)
  await refused(() => pro.startProEdit(U, SIX, '', [HOUR]), /^Your footage is 1 hour 8 minutes long/)
  await refused(() => chat.startChat(U, [SIX, FIVE], ''), /^Your footage is 11 minutes long/)
  await refused(() => pro.startProEdit(U, SIX, '', [FIVE]), /^Your footage is 11 minutes long/)
  await sql`INSERT INTO transcript_words SELECT id, 'w' FROM transcripts, generate_series(1, 6) WHERE video_id = ${HOUR}`
})
test('what fits goes: a clip sent twice counts once, a voiceover apart, an unknown length is left to the worker', opts, async () => {
  set({ PRO_EDIT_MAX_MINUTES: '10' })
  await goes(() => chat.startChat(U, [SIX, SIX, SHORT], '')); await goes(() => pro.startProEdit(U, SIX, '', [SHORT]))
  await goes(() => chat.startChat(U, [SIX, VOICE], '')); await goes(() => chat.startChat(U, [SIX, UNKNOWN], ''))
  await refused(() => chat.startChat(U, [HOUR, UNKNOWN], ''), /^Your footage is 1 hour 2 minutes/)
  await refused(() => chat.startChat(U, [SIX, LONG_VOICE], ''), /^Your voiceover is 14 minutes long/)
})
test('not set, or 0: an hour goes as it did, and the list has nothing new', opts, async () => {
  for (const v of [{}, { PRO_EDIT_MAX_MINUTES: '0' }] as Record<string, string>[]) {
    set(v); await goes(() => chat.startChat(U, [HOUR, SIX], '')); await goes(() => pro.startProEdit(U, HOUR, '', [SIX]))
    const l = await chat.listChats(U); assert.ok(!('max_minutes' in l) && l.videos.every(x => !('sound' in x)))
  }
})
test('the page is told the limit, and which file is a sound', opts, async () => {
  set({ PRO_EDIT_MAX_MINUTES: '10' })
  const l = await chat.listChats(U); assert.equal(l.max_minutes, 10); assert.deepEqual(l.videos.filter(v => v.sound).map(v => v.id).sort(), [VOICE, LONG_VOICE])
})
test('a clip too long by itself is not read ahead; the others are', opts, async () => {
  set({ PRO_BRIEF: 'on', READ_AHEAD: 'on', PRO_EDIT_MAX_MINUTES: '10' }); await clear()
  assert.equal(await chat.uploadIn(U, HOUR), false); assert.equal(await made(), 0)
  assert.equal(await chat.uploadIn(U, SIX), true); assert.equal(await chat.uploadIn(U, UNKNOWN), true)
  set({ PRO_BRIEF: 'on', READ_AHEAD: 'on' }); assert.equal(await chat.uploadIn(U, HOUR), true)
})
test('a change to an edit of an hour is never refused', opts, async () => {
  set({}); await clear()
  const { id: c } = await chat.startChat(U, [HOUR], ''); await sql`UPDATE pro_edit_jobs SET status = 'done', result = '{"state_key": "x", "final_key": "x"}'::jsonb WHERE id = ${c}`; await sql`DELETE FROM jobs`
  set({ PRO_EDIT_MAX_MINUTES: '10' })
  await chat.addVersion(U, c, 'busy', { ids: [HOUR], prompt: 'shorter', parent: c }, { language: 'Telugu', style: 'shorter' })
  assert.equal((await sql`SELECT 1 FROM jobs WHERE payload->>'parent_id' = ${c}`).length, 1)
})
test("the worker's own refusal reaches the creator as it was written", () => {
  for (const s of ['Your footage is 11 minutes long and one Pro edit takes up to 10 minutes. Use Make my clips first, then Pro edit the best clip.', 'Your voiceover is 14 minutes long and one Pro edit takes a voiceover of up to 10 minutes. Send a shorter voiceover.']) assert.equal(chat.friendly(s), s)
})
