import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// Pro edit from the phone (plan 7.11). Needs a LOCAL Postgres, as security.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
/* eslint-disable @typescript-eslint/no-explicit-any */
let user = '', other = '', token = '', theirs = '', video = '', foreign = ''
const q = async () => (await import('@/lib/db')).default
const BRIEF = { understood: 'A day out.', says: [{ label: 'Length', text: '30 seconds' }], seen: [], more_shots: 0, notes: [], questions: [{ id: 'song', ask: 'Which song?', why: '', guess: 0, choices: [{ say: 'Lofi', does: '' }, { say: 'House', does: '' }] }] }

before(async () => {
  if (!LOCAL) return
  Object.assign(process.env, { PRO_EDIT: 'on', PRO_EDIT_USERS: 'all', PRO_BRIEF: 'on', CHAT_MORE: 'on' })
  const sql = await q(), { issueSession } = await import('./tokens')
  // (the worker makes this table: its jobs/pro_brief.ts)
  await sql`CREATE TABLE IF NOT EXISTS pro_edit_briefs (edit_id uuid PRIMARY KEY REFERENCES pro_edit_jobs(id) ON DELETE CASCADE, user_id uuid NOT NULL, status text NOT NULL DEFAULT 'reading', start jsonb NOT NULL, graph_id uuid, brief jsonb, media jsonb, answers jsonb, decided jsonb, error text, created_at timestamptz NOT NULL DEFAULT now(), answered_at timestamptz)`
  const mk = async () => {
    const [{ id }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`pro-${crypto.randomUUID()}@x.test`}, 'creator', now()) RETURNING id`
    const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${id}, 'upload', 'raw/a.mp4', 'ready', 60000, 'Beach') RETURNING id`
    const [t] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id) VALUES (${v.id}) RETURNING id`
    await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t.id}, 'x', 0, 100)`
    return [id, (await issueSession(id, { platform: 'android' } as any) as any).accessToken as string, v.id]
  }
  ;[user, token, video] = await mk(); [other, theirs, foreign] = await mk()
})
after(async () => {
  if (!LOCAL) return
  const sql = await q()
  await sql`DELETE FROM jobs WHERE payload->>'user_id' IN (${user}, ${other})`
  await sql`DELETE FROM pro_edit_jobs WHERE user_id IN (${user}, ${other})`
  await sql`DELETE FROM users WHERE id IN (${user}, ${other})`; await sql.end({ timeout: 2 })
})

const send = async (r: any, method: string, chatId?: string, b?: unknown, { as = token, key }: { as?: string; key?: string } = {}): Promise<{ status: number; body: any }> => {
  const res = await r[method](new NextRequest('http://localhost/x', { method, ...(b !== undefined && { body: JSON.stringify(b) }), headers: { authorization: `Bearer ${as}`, ...(key && { 'idempotency-key': key }) } }), { params: Promise.resolve({ chatId }) })
  return { status: res.status, body: await res.json() }
}
const all = () => import('@/app/api/app/v1/pro-edit/route'), chat = () => import('@/app/api/app/v1/pro-edit/[chatId]/route')
const brief = () => import('@/app/api/app/v1/pro-edit/[chatId]/brief/route'), next = () => import('@/app/api/app/v1/pro-edit/[chatId]/next/route')
const edits = async (who = user) => (await q())`SELECT id, parent_id, prompt FROM pro_edit_jobs WHERE user_id = ${who} ORDER BY created_at`
const queued = async (id: string) => (await q())`SELECT payload FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = ${id} ORDER BY created_at`
/** The worker's part */
const planned = async (id: string) => { const sql = await q(); await sql`UPDATE pro_edit_briefs SET status = 'ready', brief = ${sql.json(BRIEF as never)} WHERE edit_id = ${id}` }
const finish = async (id: string) => { const sql = await q(); await sql`UPDATE pro_edit_jobs SET status = 'done', stage = NULL, result = ${sql.json({ final_key: `pro_edits/${id}/final.mp4`, changeable: true, reply: 'Here it is.' })} WHERE id = ${id}` }

test('from a video to a finished one: a double tap makes one edit, its plan is answered, a change is one change', db, async () => {
  const key = crypto.randomUUID(), b = { takes: [video], prompt: 'calm, 30 seconds' }
  const [one, two] = await Promise.all([send(await all(), 'POST', undefined, b, { key }), send(await all(), 'POST', undefined, b, { key })])
  assert.deepEqual([one.status, two.status, one.body.id === two.body.id, (await edits()).length], [200, 200, true, 1])
  const id = one.body.id
  let c = await send(await chat(), 'GET', id)
  assert.deepEqual([c.status, c.body.messages[0].briefing, c.body.messages[0].prompt], [200, true, 'calm, 30 seconds'])
  // (the plan is not there yet)
  assert.equal((await send(await brief(), 'POST', id, {})).status, 409)
  await planned(id)
  c = await send(await chat(), 'GET', id)
  assert.deepEqual([c.body.messages[0].status, c.body.messages[0].brief.questions[0].choices.length], ['asking', 2])
  const state = async () => (await send(await all(), 'GET')).body.chats.map((x: any) => x.status)
  assert.deepEqual(await state(), ['asking'], 'the list says the plan waits for them')
  const go = await Promise.all([1, 2].map(async () => send(await brief(), 'POST', id, { round: 0, choices: { song: 1 } })))
  assert.deepEqual([go.map(g => g.status), (await queued(id)).length], [[200, 200], 2], 'watched once, edited once')
  assert.deepEqual(go[0].body.messages[0].answered, ['House'])
  await finish(id)
  const list = await send(await all(), 'GET')
  assert.deepEqual([list.status, list.body.chats.map((x: any) => [x.id, x.status]), list.body.videos.map((v: any) => v.id)], [200, [[id, 'done']], [video]])
  const k2 = crypto.randomUUID()
  // (what a change needs is saved for a minute after the video is there)
  await (await q())`UPDATE pro_edit_jobs SET created_at = now() - interval '1 hour' WHERE id = ${id}`
  // (cut by the service without a word, where long messages are off)
  const long = await send(await chat(), 'POST', id, { prompt: 'x'.repeat(801) })
  assert.deepEqual([long.status, (await edits()).filter(e => e.parent_id).length], [400, 0])
  assert.equal((await send(await all(), 'POST', undefined, { takes: [video], prompt: 'x'.repeat(801) })).status, 400)
  const said = [await send(await chat(), 'POST', id, { prompt: 'faster' }, { key: k2 }), await send(await chat(), 'POST', id, { prompt: 'faster' }, { key: k2 })]
  assert.deepEqual([said.map(s => s.status), (await edits()).filter(e => e.parent_id).map(e => e.prompt)], [[200, 200], ['faster']], JSON.stringify(said[0].body).slice(0, 200))
  assert.deepEqual(await state(), ['queued'], 'a change is being made: not ready')
  assert.deepEqual(said[1].body.next, [], 'sent again, it does not wait for its turn as a second change')
})

test('somebody else’s edit and videos read as not there, and nothing of theirs moves', db, async () => {
  const { body: { id } } = await send(await all(), 'POST', undefined, { takes: [foreign], prompt: 'theirs' }, { as: theirs })
  await planned(id)
  const before = (await queued(id)).length
  const got = [
    await send(await chat(), 'GET', id), await send(await chat(), 'POST', id, { prompt: 'x' }), await send(await brief(), 'POST', id, {}),
    await send(await next(), 'POST', id, { id }), await send(await next(), 'DELETE', id, { id }), await send(await all(), 'POST', undefined, { takes: [foreign] }),
    await send(await chat(), 'GET', 'nope'),
  ]
  assert.deepEqual(got.map(g => g.status), [404, 404, 404, 404, 404, 404, 404])
  assert.deepEqual([(await queued(id)).length, (await edits(other)).length], [before, 1])
  assert.ok(!(await send(await all(), 'GET')).body.chats.some((c: any) => c.id === id))
})

test('only "wait" starts nothing; no video, and the tool switched off, are said', db, async () => {
  const n = (await edits()).length
  const w = await send(await all(), 'POST', undefined, { takes: [video], prompt: 'wait' })
  assert.deepEqual([w.status, typeof w.body.waits, w.body.id, (await edits()).length], [200, 'string', undefined, n])
  assert.equal((await send(await all(), 'POST', undefined, { takes: [] })).status, 400)
  process.env.PRO_EDIT = 'off'
  try { const o = await send(await all(), 'GET'); assert.deepEqual([o.status, o.body.code], [404, 'off']) } finally { process.env.PRO_EDIT = 'on' }
})
