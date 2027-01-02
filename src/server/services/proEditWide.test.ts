import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
process.env.PRO_EDIT_USERS = 'all'

// A wide Pro edit in the chat (PRO_WIDE). A throwaway Postgres (it makes its own stand-in tables, so never the site's):
//   DATABASE_URL=postgres://postgres@127.0.0.1:55482/web DB_SSL=off npx tsx --test src/server/services/proEditWide.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')
const opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
const U = '00000000-0000-0000-0000-0000000000a1', V = '00000000-0000-0000-0000-0000000000b1'
let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat')

before(async () => {
  if (!LOCAL) return
  process.env.PRO_EDIT = 'on'
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat')
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY, user_id uuid, title text, status text, duration_ms int, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcript_words (transcript_id uuid, word text)`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, result jsonb, error text, created_at timestamptz DEFAULT now())`
  await sql`ALTER TABLE videos ADD COLUMN role text`
  await sql`INSERT INTO users VALUES (${U})`
  await sql`INSERT INTO videos (id, user_id, title, status, duration_ms) VALUES (${V}, ${U}, 'beach', 'ready', 9000)`
  const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${V}, 'te') RETURNING id`
  for (let i = 0; i < 6; i++) await sql`INSERT INTO transcript_words VALUES (${t.id}, 'x')`
})
after(async () => { if (LOCAL) await sql.end({ timeout: 2 }) })
const payload = async (id: string) => (await sql`SELECT payload FROM jobs WHERE payload->>'pro_edit_job_id' = ${id}`)[0].payload as Record<string, unknown>
const start = (shape?: unknown) => chat.startChat(U, [V], 'Calm', undefined, undefined, undefined, shape).then(r => r.id)
const on = async <T>(work: () => Promise<T>) => { process.env.PRO_WIDE = 'on'; try { return await work() } finally { delete process.env.PRO_WIDE } }

test('switch off: no choice is offered, and one sent anyway is not passed on', opts, async () => {
  assert.equal('wide' in await chat.listChats(U), false)
  assert.equal('shape' in await payload(await start('wide')), false)
})

test('switch on: the choice is offered; wide goes to the worker, upright and anything else change nothing', opts, async () => {
  await on(async () => {
    assert.equal((await chat.listChats(U)).wide, true)
    assert.equal((await payload(await start('wide'))).shape, 'wide')
    for (const s of [undefined, null, 'upright', 'square', 16, { shape: 'wide' }]) assert.equal('shape' in await payload(await start(s)), false)
  })
})

test('with a plan first: the shape waits with the edit and is there when it starts', opts, async () => {
  await sql`CREATE TABLE pro_edit_briefs (edit_id uuid PRIMARY KEY, user_id uuid, status text DEFAULT 'reading', start jsonb, graph_id uuid, brief jsonb, media jsonb, answers jsonb, decided jsonb, error text, created_at timestamptz DEFAULT now(), answered_at timestamptz)`
  process.env.PRO_BRIEF = 'on'
  try {
    const id = await on(() => start('wide'))
    assert.equal((await payload(id)).shape, 'wide')
    assert.equal((await sql`SELECT start FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].start.shape, 'wide')
  } finally { delete process.env.PRO_BRIEF; await sql`DROP TABLE pro_edit_briefs` }
})

test('a finished wide edit says so, also with the switch off again; an upright one says nothing', opts, async () => {
  const id = await start(), done = (r: object) => sql`UPDATE pro_edit_jobs SET status = 'done', result = ${sql.json(r as never)} WHERE id = ${id}`
  await done({ shape: 'wide', clip_id: null, editable: true })
  const m = (await chat.getChat(U, id)).messages[0]
  assert.deepEqual([m.wide, m.clip_id, m.editable], [true, null, true])
  await done({ clip_id: null })
  assert.equal('wide' in (await chat.getChat(U, id)).messages[0], false)
})
