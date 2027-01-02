import { test, after } from 'node:test'
import assert from 'node:assert/strict'

// PRO_EDIT_USERS: who has Pro edit where PRO_EDIT=on. Wants a local database with the site's tables
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local DATABASE_URL' }
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
const ALL_ON = ['PRO_EDIT', 'PRO_BRIEF', 'PLAN_MORE', 'CHAT_MORE', 'TALK_SONG', 'REEL_SONG', 'SONG_PICKS', 'REF_FOLLOW', 'REEL_PANEL', 'READ_AHEAD', 'VOICEOVER', 'CLIPS_60']
const users = (list?: string) => { for (const k of ALL_ON) process.env[k] = 'on'; if (list === undefined) delete process.env.PRO_EDIT_USERS; else process.env.PRO_EDIT_USERS = list }
after(async () => { await (await import('@/lib/db')).default.end({ timeout: 1 }) })

test('who is on the list: by email, any case and spacing; all = everyone; empty or not set = nobody', async () => {
  const { proEditFor } = await import('./proEditAccess'), on = (PRO_EDIT_USERS: string | undefined, email: string | null, PRO_EDIT = 'on') => proEditFor({ PRO_EDIT, PRO_EDIT_USERS }, email)
  assert.equal(on(' Ravi@Example.com ,b@x.in', 'ravi@example.com'), true); assert.equal(on('ravi@example.com', ' RAVI@example.COM '), true)
  assert.equal(on('ravi@example.com', 'avi@example.com'), false); assert.equal(on('ravi@example.com', 'ravi@example.com.evil.in'), false)
  for (const v of ['all', ' ALL ', 'a@b.c, all']) assert.equal(on(v, 'any@x.in'), true, v)
  for (const v of [undefined, '', ' , ,']) assert.equal(on(v, 'any@x.in'), false, String(v))
  assert.equal(on('a@b.c', null), false); assert.equal(on('a@b.c,', ''), false)
  for (const v of ['', 'off']) assert.equal(on('all', 'any@x.in', v), false, 'the list alone switches nothing on')
})

test('nobody on the list: said once in the log, without the list', opts, async t => {
  const { mayProEdit } = await import('./proEditAccess'), warn = t.mock.method(console, 'warn', () => {}); users()
  for (let i = 0; i < 3; i++) assert.equal(await mayProEdit(crypto.randomUUID()), false)
  const said = warn.mock.calls.filter(c => /PRO_EDIT_USERS/.test(String(c.arguments[0]))); assert.equal(said.length, 1)
})

test('not on the list: every way in is refused, nothing is made; on the list: it answers', opts, async t => {
  const sql = (await import('@/lib/db')).default, { r2 } = await import('@/lib/r2'); t.mock.method(r2, 'send', async () => ({}))
  const [chat, more, panel, reel, song, talk, own, pro, people, ingest] = await Promise.all([import('./proEditChat'), import('./proEditMore'), import('./proEditPanel'), import('./proEditReel'), import('./proEditSong'), import('./proEditTalkCards'), import('./talkSong'), import('./proEdit'), import('./people'), import('./ingest')])
  const email = `Pro-${crypto.randomUUID()}@Example.test`
  const [u] = await sql`INSERT INTO users (email, plan) VALUES (${email}, 'creator') RETURNING id`, U = u.id as string
  const [v] = await sql`INSERT INTO videos (user_id, source_type, status, storage_path, duration_ms) VALUES (${U}, 'upload', 'ready', 'raw/x/v.mp4', 60000) RETURNING id`, V = v.id as string
  const [e] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, prompt, video_ids, status, result) VALUES (${V}, ${U}, 'x', ${sql.json([V])}, 'done', '{"state_key": "x", "final_key": "x"}') RETURNING id`, E = e.id as string
  const [p] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, prompt, video_ids, status) VALUES (${V}, ${U}, 'x', ${sql.json([V])}, 'queued') RETURNING id`, P = p.id as string
  await sql`INSERT INTO pro_edit_briefs (edit_id, user_id, status, brief, start) VALUES (${P}, ${U}, 'ready', '{"questions": []}', '{}')`
  users('all'); const KEY = (await own.songUpload(U, 'a.mp3', 9)).key
  const calls: Record<string, () => Promise<unknown>> = {
    chatsOf: () => chat.chatsOf(U), startChat: () => chat.startChat(U, [V], ''), referenceUpload: () => chat.referenceUpload(U, 'a.mp4', 'video/mp4', 9), clipUpload: () => chat.clipUpload(U, 'a.mp4', 'video/mp4', 9),
    getChat: () => chat.getChat(U, E), sendChange: () => chat.sendChange(U, E, 'shorter'), sendManual: () => chat.sendManual(U, E, E, {}), getElements: () => chat.getElements(U, E, E),
    getCards: () => chat.getCards(U, E, E), sendCards: () => chat.sendCards(U, E, E, []), 
    sendMessage: () => more.sendMessage(U, E, 'shorter'), sendAgain: () => more.sendAgain(U, E, crypto.randomUUID()), takeBack: () => more.takeBack(U, E, crypto.randomUUID()),
    getPanel: () => panel.getPanel(U, E, E), sendPanel: () => panel.sendPanel(U, E, E, {}), addReel: () => reel.addReel(U, E, {}, 0), setPlanSong: () => song.setPlanSong(U, P, null, 0), planSongFit: () => song.planSongFit(U, P), answerBrief: () => chat.answerBrief(U, P, {}),
    getTalkCards: () => talk.getTalkCards(U, E, E), sendTalkCards: () => talk.sendTalkCards(U, E, E, {}), answerClash: () => talk.answerClash(U, E, E, 'x'),
    songUpload: () => own.songUpload(U, 'a.mp3', 9), dropSong: () => own.dropSong(U, KEY), startProEdit: () => pro.startProEdit(U, V), getProEdit: () => pro.getProEdit(U, V),
  }
  const count = async () => (await sql`SELECT (SELECT count(*) FROM jobs)::int + (SELECT count(*) FROM pro_edit_jobs)::int AS n`)[0].n
  const voice = () => ingest.signUploadRequest(U, { method: 'POST', voice: true, file: { name: 'a.mp3', type: 'audio/mpeg', size: 9 } } as never)
  for (const list of ['someone@else.in', '']) {
    users(list); const before = await count()
    for (const [name, f] of Object.entries(calls)) await assert.rejects(f(), (x: Error & { status?: number }) => x.status === 404 && x.message === 'Not found', name)
    assert.equal(await chat.uploadIn(U, V), false); assert.equal(await people.remembersPeople(U), false); await assert.rejects(voice(), { status: 415 }); assert.equal(await count(), before)
  }
  // On the list, in another case than the account's own
  users(`x@y.in, ${email.toUpperCase()}`)
  const same: string[] = []
  for (const [name, f] of Object.entries(calls)) await f().catch((x: Error) => { if (x.message === 'Not found') same.push(name) })
  assert.deepEqual(same, [])
  assert.equal(await people.remembersPeople(U), true); assert.match((await voice() as { key: string }).key, /\.mp3$/); await chat.uploadIn(U, V)
  assert.equal((await sql`SELECT 1 FROM jobs WHERE type = 'pro_edit' AND payload->>'ahead' = 'true'`).length, 1)
})

test('a message that waited is kept, not sent, when its account is taken off the list', opts, async t => {
  const sql = (await import('@/lib/db')).default, more = await import('./proEditMore'), { r2 } = await import('@/lib/r2'); t.mock.method(r2, 'send', async () => ({}))
  users('all')
  const [u] = await sql`INSERT INTO users (email, plan) VALUES (${`w-${crypto.randomUUID()}@example.test`}, 'creator') RETURNING id`, [v] = await sql`INSERT INTO videos (user_id, source_type, status, storage_path, duration_ms) VALUES (${u.id}, 'upload', 'ready', 'raw/x/v.mp4', 60000) RETURNING id`
  const [e] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, prompt, video_ids, status) VALUES (${v.id}, ${u.id}, 'x', ${sql.json([v.id])}, 'running') RETURNING id`
  await more.sendMessage(u.id, e.id, 'make it shorter')
  await sql`UPDATE pro_edit_jobs SET status = 'done', result = '{"state_key": "x", "final_key": "x"}' WHERE id = ${e.id}`; users('someone@else.in'); await more.sweepSaid()
  assert.equal((await sql`SELECT state FROM pro_edit_said WHERE chat_id = ${e.id}`)[0]?.state, 'held'); assert.equal((await sql`SELECT 1 FROM pro_edit_jobs WHERE parent_id = ${e.id}`).length, 0)
})
