import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'
process.env.PRO_EDIT_USERS = 'all'

// The creator's own song with a talking head Pro edit (TALK_SONG, off). Wants an empty throwaway Postgres (its tables are made here);
// storage is pretended:
//   DATABASE_URL=postgres://postgres@127.0.0.1:55482/web DB_SSL=off npx tsx --test src/server/services/talkSong.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
const set = (v: Record<string, string>) => { for (const k of ['PRO_EDIT', 'PRO_BRIEF', 'TALK_SONG', 'REEL_SONG']) delete process.env[k]; Object.assign(process.env, v) }
const ON = { PRO_EDIT: 'on', TALK_SONG: 'on' }, U = randomUUID(), OTHER = randomUUID()
const status = (n: number, words?: RegExp) => (e: { status?: number; message: string }) => { assert.equal(e.status, n, e.message); if (words) assert.match(e.message, words); return true }

let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat'), song: typeof import('./talkSong'), r2: FakeR2
before(async () => {
  r2 = await startFakeR2(); useLocalTestSettings(r2)
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat'); song = await import('./talkSong')
  if (!LOCAL) return
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, title text, status text, duration_ms int, role text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcript_words (transcript_id uuid, word text)`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid REFERENCES videos(id) ON DELETE CASCADE, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, error text, result jsonb, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_briefs (edit_id uuid PRIMARY KEY, user_id uuid, start jsonb, status text DEFAULT 'reading', brief jsonb, media jsonb, answers jsonb, answered_at timestamptz)`
  await sql`INSERT INTO users VALUES (${U}), (${OTHER})`
})
after(async () => { await sql.end({ timeout: 2 }); await r2.close() })

const video = async (u = U) => { const [v] = await sql`INSERT INTO videos (user_id, title, status) VALUES (${u}, 'x', 'ready') RETURNING id`; const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${v.id}, 'te') RETURNING id`; await sql`INSERT INTO transcript_words VALUES (${t.id}, 'x')`; return v.id as string }
const upload = async (u = U, name = 'Naa song.mp3', size = 1000) => { const { key } = await song.songUpload(u, name, size); r2.put(key, size); return key }
const jobOf = async (id: string) => (await sql`SELECT payload FROM jobs WHERE payload->>'pro_edit_job_id' = ${id}`)[0].payload as Record<string, unknown>
const done = async (o: { kind?: object; song?: object | null; video?: string } = {}) => { const v = o.video ?? await video(); const [r] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status, result) VALUES (${v}, ${U}, ${sql.json([v])}, 'done', ${sql.json({ changeable: true, final_key: 'x', reply: 'Here.', ...o.kind, ...(o.song ? { song: o.song } : {}) } as never)}) RETURNING id`; return { id: r.id as string, video: v } }

test('the switch: off by default, and only with Pro edit itself', () => {
  set({}); assert.equal(song.talkSongOn(), false); set({ TALK_SONG: 'on' }); assert.equal(song.talkSongOn(), false)
  set({ PRO_EDIT: 'on' }); assert.equal(song.talkSongOn(), false); set(ON); assert.equal(song.talkSongOn(), true)
})
test('the key is the server\'s own, under the signed-in person\'s id; the type and the size are signed', async () => {
  set(ON)
  const a = await song.songUpload(U, '../../other/evil.MP3', 1234)
  assert.match(a.key, new RegExp(`^pro_edit_songs/${U}/[0-9a-f-]{36}\\.mp3$`)); assert.equal(a.headers['Content-Type'], 'audio/mpeg')
  assert.match(decodeURIComponent(new URL(a.url).searchParams.get('X-Amz-SignedHeaders')!), /content-length;content-type/)
  await assert.rejects(song.songUpload(U, 'a.pdf', 5), status(415)); await assert.rejects(song.songUpload(U, 'a.mp3', 9e9), status(413))
  set({ PRO_EDIT: 'on' }); await assert.rejects(song.songUpload(U, 'a.mp3', 5), status(404)); await assert.rejects(song.dropSong(U, a.key), status(404))
})
test('a song sent: only their own, there, and of a fair size', async () => {
  set(ON)
  const key = await upload(), theirs = await upload(OTHER)
  assert.deepEqual(await song.checkedSong(U, { key, name: ' Naa\n<b>song.mp3 ' }), { key, name: 'Naa b song.mp3' })
  assert.equal(await song.checkedSong(U, undefined), null); assert.equal(await song.checkedSong(U, null), null)
  for (const k of [theirs, `raw/${U}/x.mp3`, `pro_edit_songs/${U}/../${OTHER}/x.mp3`, `pro_edit_songs/${U}/x.mp3`, `pro_edit_songs/${U}/`, 7, `${key}/x`]) await assert.rejects(song.checkedSong(U, { key: k }), status(404))
  await assert.rejects(song.checkedSong(U, { key: `pro_edit_songs/${U}/${randomUUID()}.mp3` }), status(409, /Add it again/))
  r2.put(key, 9e8); await assert.rejects(song.checkedSong(U, { key }), status(413)); assert.equal(r2.files.has(key), false)
  assert.equal(r2.files.has(theirs), true)
})
test('a new edit carries it to the worker, also past the questions; switched off, nothing of it does', opts, async () => {
  set(ON)
  const key = await upload(), v = await video(), a = await chat.startChat(U, [v], 'calm', undefined, undefined, { key, name: 'Naa song.mp3' })
  const p = await jobOf(a.id); assert.deepEqual([p.song_key, p.song_name], [key, 'Naa song.mp3'])
  assert.equal((await chat.getChat(U, a.id)).messages[0].song?.sent, 'Naa song.mp3'); assert.equal((await chat.listChats(U)).song, true)
  set({ ...ON, PRO_BRIEF: 'on' })
  const b = await chat.startChat(U, [v], '', undefined, undefined, { key, name: 'x' }); await sql`UPDATE pro_edit_briefs SET status = 'ready' WHERE edit_id = ${b.id}`
  await sql`DELETE FROM jobs WHERE payload->>'pro_edit_job_id' = ${b.id}`; await chat.answerBrief(U, b.id, {}); assert.equal((await jobOf(b.id)).song_key, key)
  set({ PRO_EDIT: 'on' })
  const c = await chat.startChat(U, [v], '', undefined, undefined, { key, name: 'x' }), off = await jobOf(c.id)
  assert.deepEqual([Object.keys(off).sort(), 'song' in (await chat.getChat(U, a.id)).messages[0], 'song' in await chat.listChats(U)], [['about', 'language', 'pro_edit_job_id', 'user_id', 'video_id'], false, false])
})
test('another account\'s song starts nothing', opts, async () => {
  set(ON)
  const theirs = await upload(OTHER), v = await video(), n = async () => (await sql`SELECT count(*)::int AS n FROM pro_edit_jobs`)[0].n, was = await n()
  await assert.rejects(chat.startChat(U, [v], '', undefined, undefined, { key: theirs }), status(404)); const d = await done()
  await assert.rejects(chat.sendChange(U, d.id, 'x', { key: theirs }), status(404)); assert.equal(await n(), was + 1)
})
test('with a later message, or as the message itself; only where someone talks to the camera', opts, async () => {
  set(ON)
  const a = await done(), key = await upload(), c = await chat.sendChange(U, a.id, '', { key, name: 'B.mp3' }), p = await jobOf(c.id)
  assert.deepEqual([p.style, p.song_key, p.song_name, p.parent_id], ['Use my song.', key, 'B.mp3', a.id])
  const b = await done(); await assert.rejects(chat.sendChange(U, b.id, '  '), status(400)); await chat.sendChange(U, b.id, 'yellow captions', { key, name: 'B' })
  const reel = await done({ kind: { montage: {} } }); await assert.rejects(chat.sendChange(U, reel.id, 'faster', { key }), status(409, /talks to the camera/))
  set({ PRO_EDIT: 'on' }); const d = await done(); await assert.rejects(chat.sendChange(U, d.id, '', { key }), status(400))
})
test('the music they muted by hand does not mute the song they send now', () => {
  assert.deepEqual(song.withoutMute({ music: { on: false, file_key: 'audio/u/x.mp3', adjust_db: 2 }, broll: [] as never }), { music: { adjust_db: 2 }, broll: [] })
  assert.deepEqual(song.withoutMute({ music: { on: false } }), {}); assert.deepEqual(song.withoutMute({}), {})
})
test('what the finished edit says of it', () => {
  const said = (given: string | null, result: unknown, kind?: string) => song.songShown(given, result, kind)
  assert.equal(said(null, { reply: 'x' }), undefined)
  assert.deepEqual(said('A.mp3', { song: { name: 'A', on: true } }), { sent: 'A.mp3', playing: 'A' })
  assert.deepEqual(said(null, { song: { name: 'A', on: true } }), { playing: 'A' }, 'a later version still has it')
  assert.deepEqual(said(null, { song: { name: null, on: true } }), { playing: 'Your song' })
  assert.equal(said(null, { song: { name: 'A', on: false, available: true } }), undefined, 'they took it out')
  assert.match(said('A.mp3', { song: { name: 'A', on: false, problem: 'silent' }, reply: 'Done.' })!.problem!, /^Your song was not used\. .*silent/)
  assert.equal(said('A.mp3', { song: { on: false, problem: 'silent' }, reply: 'I could not hear anything in the song you sent: it is silent, so…' })!.problem, 'Your song was not used.', 'why is in the reply already')
  assert.deepEqual(Object.keys(said('B.mp3', { song: { name: 'A', on: true, problem: 'too_long' } })!), ['sent', 'playing', 'problem'])
  assert.match(said('A.mp3', { song: { on: false, problem: 'constructor' } })!.problem!, /^Your song was not used\. I could not open it/)
  assert.match(said('A.mp3', { montage: {} }, 'music')!.problem!, /talks to the camera/)
  assert.equal(said('A.mp3', { reply: 'x' })!.problem, 'Your song was not used in this edit.'); assert.equal(said('A.mp3', { song: { name: 'A', on: false } })!.problem, 'Your song was not used in this edit.')
})
test('REEL_SONG=on: a reel takes it too, new or finished, and a vlog that can be changed', opts, async () => {
  const chat = await import('./proEditChat'), mine = async () => ({ key: await upload(), name: 'Naa song' }), reel = (await done({ kind: { montage: { x: 1 } } })).id
  set(ON); await assert.rejects(chat.sendChange(U, reel, '', await mine()), /talks to the camera/)
  set({ ...ON, REEL_SONG: 'on' }); const s = await mine(), { id } = await chat.sendChange(U, reel, '', s), p = await jobOf(id)
  assert.deepEqual([p.song_key, p.song_name, p.style], [s.key, s.name, 'Use my song.']); assert.equal((await chat.listChats(U)).reel_song, true)
  const v = await mine(), vlog = await chat.sendChange(U, (await done({ kind: { own_sound: { kind: 'vlog' }, voiceover: { taken: 3 } } })).id, '', v); assert.equal((await jobOf(vlog.id)).song_key, v.key)
  await assert.rejects(chat.sendChange(U, (await done({ kind: { own_sound: { kind: 'vlog' } } })).id, '', await mine()), /Start a new edit with the same clips/)
  assert.deepEqual(song.songShown('A.mp3', { voiceover: {}, song: { name: 'A', on: true } }, 'vlog'), { sent: 'A.mp3', playing: 'A' })
  assert.deepEqual(song.songShown('A.mp3', { montage: {}, song: { name: 'A', on: true } }, 'music'), { sent: 'A.mp3', playing: 'A' }); assert.match(song.songShown('A.mp3', { montage: {}, song: { on: false, problem: 'silent' } }, 'music')!.problem!, /silent/)
  set(ON); assert.equal((await chat.listChats(U)).reel_song, undefined)
})
test('an upload no longer wanted goes; one an edit is waiting for, or another\'s, does not', opts, async () => {
  set(ON)
  const loose = await upload(), used = await upload(), theirs = await upload(OTHER)
  await chat.startChat(U, [await video()], '', undefined, undefined, { key: used })
  await song.dropSong(U, loose); await song.dropSong(U, used); await assert.rejects(song.dropSong(U, theirs), status(404))
  assert.deepEqual([loose, used, theirs].map(k => r2.files.has(k)), [false, true, true])
})
test('uploads left behind go after a day, when they add another: not those an edit waits for', opts, async () => {
  set(ON)
  const old = await upload(), fresh = await upload(), waiting = await upload(), asking = await upload(), failed = await upload(), day = 864e5, now = Date.now()
  await chat.startChat(U, [await video()], '', undefined, undefined, { key: waiting })
  const [q] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, status) VALUES (${await video()}, ${U}, 'queued') RETURNING id`; await sql`INSERT INTO pro_edit_briefs (edit_id, user_id, start) VALUES (${q.id}, ${U}, ${sql.json({ song_key: asking })})`
  const f = await chat.startChat(U, [await video()], '', undefined, undefined, { key: failed }); await sql`UPDATE pro_edit_jobs SET status = 'failed' WHERE id = ${f.id}`; await sql`UPDATE jobs SET status = 'failed' WHERE payload->>'pro_edit_job_id' = ${f.id}`
  await song.sweepSongs(U, { now, list: async () => [old, waiting, asking, failed].map(key => ({ key, at: now - 2 * day })).concat([{ key: fresh, at: now - 1000 }, { key: 'x', at: NaN }]) })
  assert.deepEqual([old, fresh, waiting, asking, failed].map(k => r2.files.has(k)), [false, true, true, true, false])
})
test('a deleted video takes the song of its edits, sent or already in them; other edits keep theirs', opts, async () => {
  set(ON)
  const v = await video(), key = await upload(), a = await chat.startChat(U, [v], '', undefined, undefined, { key }), later = await done({ video: v })
  const other = await done({ song: { name: 'A', on: true } }), plain = await done()
  assert.deepEqual((await song.songKeysOfVideos(U, [v])).sort(), [key, `pro_edits/${a.id}/run.tar`, `pro_edits/${later.id}/run.tar`].sort())
  assert.deepEqual(await song.songKeysOfVideos(U, [other.video]), [`pro_edits/${other.id}/run.tar`])
  assert.deepEqual(await song.songKeysOfVideos(U, [plain.video]), []); assert.deepEqual(await song.songKeysOfVideos(OTHER, [v]), [])
})
test('a deleted account takes every upload, and all that its edits with a song kept; nobody else\'s', opts, async () => {
  set({})
  const mine = await (set(ON), upload()), theirs = await upload(OTHER), e = await done({ song: { name: 'A', on: true } }), plain = await done()
  for (const k of [`pro_edits/${e.id}/run.tar`, `pro_edits/${e.id}/edit/9_own_song_cut.wav`, `pro_edits/${plain.id}/run.tar`]) r2.put(k)
  set({})   // (switched off since: what is there still goes)
  const keys = await song.songKeysOfAccount(U)
  for (const k of [mine, `pro_edits/${e.id}/run.tar`, `pro_edits/${e.id}/edit/9_own_song_cut.wav`]) assert.ok(keys.includes(k), k)
  assert.ok(!keys.includes(theirs)); assert.ok(!keys.includes(`pro_edits/${plain.id}/run.tar`))
})
test('nothing of this stops a deletion: no table, no storage', opts, async () => {
  await sql`ALTER TABLE pro_edit_jobs RENAME TO away`
  try { assert.deepEqual(await song.songKeysOfVideos(U, [randomUUID()]), []); assert.ok(Array.isArray(await song.songKeysOfAccount(U))) } finally { await sql`ALTER TABLE away RENAME TO pro_edit_jobs` }
})
