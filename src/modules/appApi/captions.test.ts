import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// A clip's captions from the phone (plan 7.1). Needs a LOCAL Postgres, as security.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
/* eslint-disable @typescript-eslint/no-explicit-any */
const id = () => crypto.randomUUID()
let user = '', other = '', token = '', theirs = '', video = '', clip = '', word = '', far = ''
const q = async () => (await import('@/lib/db')).default

before(async () => {
  if (!LOCAL) return
  const sql = await q(), { issueSession } = await import('./tokens')
  const mk = async () => { const [{ id: u }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`cap-${id()}@x.test`}, 'creator', now()) RETURNING id`; return [u, (await issueSession(u, { platform: 'android' })).accessToken] }
  ;[user, token] = await mk(); [other, theirs] = await mk()
  ;[{ id: video }] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${user}, 'upload', 'raw/a.mp4', 'ready', 600000, 'V') RETURNING id`
  ;[{ id: clip }] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${video}, 'C', 10000, 40000, 'done') RETURNING id`
  const [{ id: t }] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id, language) VALUES (${video}, 'te-IN') RETURNING id`
  const say = async (text: string, at: number) => (await sql<{ id: string }[]>`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t}, ${text}, ${at}, ${at + 400}) RETURNING id`)[0].id
  word = await say('నమస్తె', 11000); far = await say('far', 500000)
})
after(async () => { if (!LOCAL) return; const sql = await q(); await sql`DELETE FROM users WHERE id IN (${user}, ${other})`; await sql.end({ timeout: 2 }) })

const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', b?: unknown, { as = token, key, query = '' }: { as?: string; key?: string; query?: string } = {}): Promise<{ status: number; body: any }> => {
  const r = (await import('@/app/api/app/v1/clips/[clipId]/captions/route'))[method]
  const res = await r(new NextRequest(`http://localhost/x${query}`, { method, ...(b !== undefined && { body: JSON.stringify(b) }), headers: { authorization: `Bearer ${as}`, ...(key && { 'idempotency-key': key }) } }), { params: Promise.resolve({ clipId: clip }) })
  return { status: res.status, body: await res.json() }
}
const jobs = async () => (await q())`SELECT id, status FROM jobs WHERE type = 'transcribe' AND payload->>'clip_id' = ${clip}`

test('the words this clip can reach, and a word put right stays right', db, async () => {
  const a = await call('GET')
  assert.deepEqual([a.status, a.body.state, a.body.words.map((w: any) => w.id)], [200, 'none', [word]], JSON.stringify(a.body))
  assert.equal((await call('PATCH', { id: word, field: 'word', text: ' నమస్తే ' })).status, 200)
  assert.equal((await call('GET')).body.words[0].word, 'నమస్తే')
})

test('somebody else’s clip, a word of another video, no text: refused, nothing written', db, async () => {
  for (const [m, b] of [['GET'], ['POST', {}], ['PATCH', { id: word, field: 'word', text: 'x' }], ['DELETE', { job: id() }]] as const) assert.equal((await call(m, b, { as: theirs })).status, 404, m)
  const sql = await q()
  const [{ id: v2 }] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, status) VALUES (${other}, 'upload', 'ready') RETURNING id`
  const [{ id: t2 }] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id, language) VALUES (${v2}, 'te-IN') RETURNING id`
  const [{ id: w2 }] = await sql<{ id: string }[]>`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t2}, 'secret', 0, 400) RETURNING id`
  assert.equal((await call('PATCH', { id: w2, field: 'word', text: 'x' })).status, 404)
  assert.equal((await sql`SELECT word FROM transcript_words WHERE id = ${w2}`)[0].word, 'secret')
  assert.equal((await call('PATCH', { id: word, field: 'word', text: '  ' })).status, 400)
  assert.equal((await call('PATCH', { id: word, field: 'transcript_id', text: 'x' })).status, 400)
  assert.equal((await jobs()).length, 0)
  assert.ok(far)
})

test('asked for twice: one reading; watched, stopped, failed', db, async () => {
  const sql = await q(), a = await call('POST', { fresh: true }, { key: 'captions-key-1' })
  assert.equal(a.status, 200, JSON.stringify(a.body))
  const again = await call('POST', { fresh: true }, { key: 'captions-key-1' }), tapped = await call('POST', { fresh: true }, { key: 'captions-key-2' })
  assert.deepEqual([again.body.job, tapped.body.job, (await jobs()).length], [a.body.job, a.body.job, 1])
  const w = await call('GET')
  assert.deepEqual([w.body.state, w.body.job, w.body.words, typeof w.body.place], ['waiting', a.body.job, null, 'number'])
  assert.deepEqual((await call('DELETE', { job: a.body.job })).body, { stopped: true })
  assert.equal((await call('GET', undefined, { query: `?job=${a.body.job}` })).body.state, 'none')
  await sql`UPDATE jobs SET error = 'Command failed: ffmpeg secret' WHERE id = ${a.body.job}`
  const f = await call('GET', undefined, { query: `?job=${a.body.job}` })
  assert.deepEqual([f.body.state, f.body.reason, f.body.words.length], ['failed', 'The video file could not be read.', 1])
})

test('an export’s own reading: not shown as theirs, and not stopped from here', db, async () => {
  const sql = await q()
  const [{ id: j }] = await sql<{ id: string }[]>`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: video, clip_id: clip, render_after: { clip_id: clip } })}, 'queued') RETURNING id`
  try {
    assert.equal((await call('GET')).body.state, 'none')
    assert.deepEqual((await call('DELETE', { job: j })).body, { stopped: false })
    assert.equal((await sql`SELECT status FROM jobs WHERE id = ${j}`)[0].status, 'queued')
  } finally { await sql`DELETE FROM jobs WHERE id = ${j}` }
})
