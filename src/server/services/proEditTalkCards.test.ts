import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
process.env.PRO_EDIT_USERS = 'all'

// The lines of a talking head edit as cards: the site's side. A throwaway Postgres (it makes its own stand-in tables, so never the site's):
//   DATABASE_URL=postgres://postgres@127.0.0.1:55482/web DB_SSL=off npx tsx --test src/server/services/proEditTalkCards.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
const U = '00000000-0000-0000-0000-0000000000a1', U2 = '00000000-0000-0000-0000-0000000000a2', V = '00000000-0000-0000-0000-0000000000b1', C = '00000000-0000-0000-0000-0000000000c9'
const line = (id: string, more: object = {}) => ({ id, words: ['one', 'two', '•••'].map(t => ({ t, ms: 400 })), cut: [0, 0], in: true, shots: [], picture: `pro_edits/x/cards/${id}.jpg`, ...more })
const SAVED = { v: 1, kind: 'talk', edit: 'x', guarded: true, length_ms: 9000, loose: [], lines: [line('t1w0', { shots: [{ id: 'graphic:t1w1', kind: 'graphic', what: 'Rice', ms: 900, on: true, picture: null }] }), line('t1w3'), line('t1w6', { in: false })] }
const plan = (order: string[], shots: object[] = []) => ({ lines: [...order, ...SAVED.lines.map(l => l.id).filter(id => !order.includes(id))].map(id => ({ id, in: order.includes(id), cut: [0, 0] })), shots })
let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat'), talk: typeof import('./proEditTalkCards'), storage: Server, files: Record<string, unknown> = {}
before(async () => {
  if (!LOCAL) return
  process.env.PRO_EDIT = 'on'
  storage = createServer((q, r) => { const f = Object.keys(files).find(k => q.url!.includes(k)); if (!f) { r.writeHead(404).end(); return } r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(files[f])) })
  await new Promise<void>(done => storage.listen(0, '127.0.0.1', done))
  Object.assign(process.env, { R2_ENDPOINT: `http://127.0.0.1:${(storage.address() as { port: number }).port}`, R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x' })
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat'); talk = await import('./proEditTalkCards')
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY, user_id uuid, title text, status text, duration_ms int, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, result jsonb, error text, created_at timestamptz DEFAULT now())`
  await sql`INSERT INTO users VALUES (${U}), (${U2})`; await sql`INSERT INTO videos VALUES (${V}, ${U}, 'talk', 'ready', 9000)`
})
after(async () => { if (LOCAL) { await sql.end({ timeout: 2 }); storage.close() } })
const made = async (result: object, parent: string | null = null, saved?: object) => { const [r] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status, result, parent_id) VALUES (${V}, ${U}, ${sql.json([V])}, 'done', ${sql.json(result as never)}, ${parent}) RETURNING id`; if (saved) files[`pro_edits/${r.id}/talk_cards.json`] = saved; return r.id as string }
const status = (code: number, says: RegExp) => (e: { status?: number; message: string }) => { assert.equal(e.status, code, e.message); assert.match(e.message, says); return true }, payload = async (id: string) => (await sql`SELECT payload FROM jobs WHERE payload->>'pro_edit_job_id' = ${id}`)[0].payload

test('the lines are shown, and a plan sent is one change by hand with no message in it', opts, async () => {
  const id = await made({ talk_cards: true, final_key: 'f', changeable: true }, null, SAVED), row = await talk.getTalkCards(U, id, id)
  assert.deepEqual([row.edit_id, row.lines.map(l => l.id), row.lines[0].words[2].t, row.lines[0].shots[0].what], [id, ['t1w0', 't1w3', 't1w6'], '•••', 'Rice']); assert.match(row.lines[0].url!, /cards\/t1w0\.jpg/); assert.ok(!JSON.stringify(row).includes('"picture"'))
  assert.equal((await chat.getChat(U, id)).messages[0].talk_cards, true)
  const sent = plan(['t1w6', 't1w0'], [{ id: 'graphic:t1w1', on: false }]), { id: next } = await talk.sendTalkCards(U, id, id, sent), p = await payload(next), [e] = await sql`SELECT parent_id, prompt FROM pro_edit_jobs WHERE id = ${next}`
  assert.deepEqual([p.talk_cards, p.parent_id, p.style, p.cards, e.parent_id], [sent, id, undefined, undefined, id]); assert.equal(e.prompt, 'Edited by hand: 1 line out, 1 line back, another order, 1 graphic out')
  await assert.rejects(talk.sendTalkCards(U, id, id, sent), status(409, /Wait for this edit to finish/))
})
test('refused in words: not theirs, nothing changed, an older version, one from another chat, no cards, not saved for changes', opts, async () => {
  const id = await made({ talk_cards: true, final_key: 'f' }, null, SAVED), other = await made({ talk_cards: true, final_key: 'f' }, null, SAVED), go = plan(['t1w0'])
  await assert.rejects(talk.getTalkCards(U2, id, id), status(404, /Not found/)); await assert.rejects(talk.sendTalkCards(U2, id, id, go), status(404, /Not found/)); await assert.rejects(talk.answerClash(U2, id, id, { cancel: true }), status(404, /Not found/))
  await assert.rejects(talk.sendTalkCards(U, id, other, go), status(404, /Not found/)); await assert.rejects(talk.getTalkCards(U, id, other), status(404, /Not found/))
  await assert.rejects(talk.sendTalkCards(U, id, id, plan(['t1w0', 't1w3'])), status(400, /Nothing was changed/)); await assert.rejects(talk.sendTalkCards(U, id, id, plan([])), status(400, /One line has to stay/)); await assert.rejects(talk.sendTalkCards(U, id, id, null), status(400, /could not be read/))
  const kept = await made({ talk_cards: true, final_key: 'f', state_of: id }, id); assert.equal((await talk.getTalkCards(U, id, kept)).lines.length, 3)
  await assert.rejects(talk.sendTalkCards(U, id, id, go), status(409, /has changed since/)); assert.ok((await talk.sendTalkCards(U, id, kept, go)).id)
  const old = await made({ final_key: 'f' }); await assert.rejects(talk.getTalkCards(U, old, old), status(409, /no cards/)); await assert.rejects(talk.sendTalkCards(U, old, old, go), status(409, /no cards/)); assert.equal('talk_cards' in (await chat.getChat(U, old)).messages[0], false)
  const stuck = await made({ talk_cards: true, final_key: 'f', changeable: false }, null, SAVED); await assert.rejects(talk.sendTalkCards(U, stuck, stuck, go), status(409, /cannot be changed/))
  process.env.PRO_EDIT = ''; try { await assert.rejects(talk.getTalkCards(U, id, id), status(404, /Not found/)) } finally { process.env.PRO_EDIT = 'on' }
})
test('the question of a clash is answered for every part, or cancelled', opts, async () => {
  const ask = { items: [{ part: 'line:t1w0', name: 'this line', by: 'chat', earlier: 'private words' }, { part: 'music', name: 'the music' }] }, id = await made({ talk_cards: true, final_key: 'f', talk: { ask } }, null, SAVED)
  assert.deepEqual((await chat.getChat(U, id)).messages[0].clash, [{ part: 'line:t1w0', name: 'this line' }, { part: 'music', name: 'the music' }])
  for (const bad of [{}, 'x', { choices: { music: 'keep' } }, { choices: { music: 'keep', 'line:t1w0': 'maybe' } }]) await assert.rejects(talk.answerClash(U, id, id, bad), status(400, /one answer for each/))
  const { id: a } = await talk.answerClash(U, id, id, { choices: { music: 'keep', 'line:t1w0': 'override', junk: 'keep' } }), p = await payload(a); assert.deepEqual([p.clash, p.style], [{ choices: { 'line:t1w0': 'override', music: 'keep' } }, undefined])
  const b = await made({ talk_cards: true, final_key: 'f', talk: { ask } }, null, SAVED); assert.deepEqual((await payload((await talk.answerClash(U, b, b, { cancel: true })).id)).clash, { cancel: true })
  const none = await made({ talk_cards: true, final_key: 'f', talk: { ask: null } }, null, SAVED); await assert.rejects(talk.answerClash(U, none, none, { cancel: true }), status(409, /no question/))
})
