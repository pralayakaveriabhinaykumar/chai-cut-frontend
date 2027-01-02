import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
process.env.PRO_EDIT_USERS = 'all'

// A sound file and tens of clips in the Pro edit chat (VOICEOVER, off). The chat's own tests want a throwaway Postgres:
//   DATABASE_URL=postgres://postgres@127.0.0.1:55482/web DB_SSL=off npx tsx --test src/server/services/voiceoverUpload.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
let uploadExtension: typeof import('./ingest').uploadExtension, mostTakes: typeof import('./proEdit').mostTakes, proVoiceoverOn: typeof import('./proEdit').proVoiceoverOn
let sortPicked: typeof import('@/modules/upload/pickedFiles').sortPicked, tooMany: typeof import('@/modules/upload/pickedFiles').tooMany, needsConversion: typeof import('@/lib/shared/constants').needsConversion
const set = (v: Record<string, string>) => { for (const k of ['PRO_EDIT', 'PRO_BRIEF', 'VOICEOVER']) delete process.env[k]; Object.assign(process.env, v) }
const refused = (f: () => unknown) => assert.throws(f, (e: { status?: number }) => e.status === 415)

test('the switch: only with Pro edit itself on', () => {
  set({ VOICEOVER: 'on' }); assert.deepEqual([proVoiceoverOn(), mostTakes()], [false, 12])
  set({ PRO_EDIT: 'on' }); assert.deepEqual([proVoiceoverOn(), mostTakes()], [false, 12])
  set({ PRO_EDIT: 'on', VOICEOVER: 'on' }); assert.deepEqual([proVoiceoverOn(), mostTakes()], [false, 12], 'nobody to ask whose voice it is')
  set({ PRO_EDIT: 'on', PRO_BRIEF: 'on', VOICEOVER: 'on' }); assert.deepEqual([proVoiceoverOn(), mostTakes()], [true, 60])
})
test('a sound file is stored under its own ending where a voiceover may be sent, and refused everywhere else', () => {
  for (const [name, type] of [['voice.mp3', 'audio/mpeg'], ['voice.m4a', 'audio/x-m4a'], ['Voice 1.WAV', '']]) {
    const ext = uploadExtension(name, type, false, true)
    assert.equal(ext, name.slice(name.lastIndexOf('.')).toLowerCase())
    assert.ok(needsConversion(`x${ext}`), 'the worker makes it an MP4 first')
    refused(() => uploadExtension(name, type)); refused(() => uploadExtension(name, type, true, true))
  }
  assert.equal(uploadExtension('memo', 'audio/mp4', false, true), '.m4a')
  refused(() => uploadExtension('notes.txt', 'text/plain', false, true))
  assert.equal(uploadExtension('a.mp4', 'video/mp4', false, true), '.mp4')
})
test('the files picked: sound only with the switch on, and what is left out is named', () => {
  const f = [{ name: 'a.mov', type: '' }, { name: 'v.mp3', type: 'audio/mpeg' }, { name: 'x.pdf', type: 'application/pdf' }]
  assert.deepEqual(sortPicked(f, false).take.map(x => x.name), ['a.mov'])
  assert.deepEqual([sortPicked(f, true).take.map(x => x.name), sortPicked(f, true).skipped], [['a.mov', 'v.mp3'], ['x.pdf']])
  assert.equal(tooMany(60, 60), null)
  assert.match(tooMany(61, 60)!, /up to 60 clips, and this would be 61. Take 1 out/)
})

test('what a voiceover edit could not do reaches the creator in its own words; any other error stays in the logs', async () => {
  const { friendly } = await import('./proEditChat')
  for (const e of ['Your voiceover is 18 seconds and your clips have about 8 seconds of different pictures to put over it. Add about 3 more clips, or a shorter voiceover.', 'Your voiceover could not be opened: please upload it again', 'You sent only a voice: add your clips too, and I will lay them over it.', 'There are no words in your voiceover']) {
    assert.equal(friendly(e), e); assert.equal(friendly(`Error: ${e}`), e)
  }
  for (const e of ['These clips do not have enough different moments for a montage: add a few more, or longer ones', 'These clips could not be put together as a reel this time. Nothing is wrong with them: please try again.']) assert.equal(friendly(`Error: ${e}`), e)
  for (const e of ['ffmpeg: Your voiceover is broken /tmp/x', 'connect ECONNREFUSED']) assert.match(friendly(e), /^The edit could not be finished/)
})

const U = '00000000-0000-0000-0000-0000000000a1', V = Array.from({ length: 70 }, (_, i) => `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`)
let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat')
before(async () => {
  ;({ uploadExtension } = await import('./ingest')); ({ mostTakes, proVoiceoverOn } = await import('./proEdit')); ({ sortPicked, tooMany } = await import('@/modules/upload/pickedFiles')); ({ needsConversion } = await import('@/lib/shared/constants'))
  if (!LOCAL) return
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat')
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY, user_id uuid, title text, status text, duration_ms int, role text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcript_words (transcript_id uuid, word text)`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, error text, result jsonb, created_at timestamptz DEFAULT now())`
  await sql`INSERT INTO users VALUES (${U})`
  for (const v of V) { await sql`INSERT INTO videos (id, user_id, title, status) VALUES (${v}, ${U}, 'x', 'ready')`; const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${v}, 'te') RETURNING id`; await sql`INSERT INTO transcript_words VALUES (${t.id}, 'x')` }
})
after(async () => { const db = (await import('@/lib/db')).default; await db.end({ timeout: 2 }) })
const sent = async (n: number) => { const { id } = await chat.startChat(U, V.slice(0, n), ''); const [j] = await sql`SELECT payload FROM jobs WHERE payload->>'pro_edit_job_id' = ${id}`; return (j.payload as { video_ids: string[] }).video_ids.length }

test('sent the moment its upload ends: the last file\'s words are read too, once', opts, async () => {
  set({ PRO_EDIT: 'on' })
  const [a, b, c] = V.slice(60, 63), full = async (v: string) => (await sql`SELECT status FROM jobs WHERE type = 'transcribe' AND payload->>'video_id' = ${v} AND payload->>'transcribe_full' = 'true'`).length
  await sql`DELETE FROM transcript_words WHERE transcript_id IN (SELECT id FROM transcripts WHERE video_id = ANY(${[a, b, c]}))`
  // (the upload's own job: it makes the file ready and reads no words)
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: a, transcribe_full: false })}, 'queued'), ('transcribe', ${sql.json({ video_id: c, transcribe_full: true })}, 'processing')`
  await chat.startChat(U, [a, c], '')
  assert.deepEqual([await full(a), await full(c)], [0, 1], 'with the switch off, as it always was')
  set({ PRO_EDIT: 'on', PRO_BRIEF: 'on' })
  await chat.startChat(U, [a, c], '')
  assert.deepEqual([await full(a), await full(c)], [1, 1])
})
test('switch off: as it was, the first 12', opts, async () => { set({ PRO_EDIT: 'on' }); assert.equal(await sent(20), 12); assert.equal((await chat.listChats(U)).voiceover, undefined) })
test('switch on: 40 clips all reach the edit; 70 are refused with how many to take out, and no edit is started', opts, async () => {
  set({ PRO_EDIT: 'on', PRO_BRIEF: 'on', VOICEOVER: 'on' })
  assert.equal(await sent(40), 40)
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM pro_edit_jobs`
  await assert.rejects(chat.startChat(U, V, ''), (e: { status?: number; message: string }) => e.status === 400 && /up to 60 clips and you added 70. Take 10 out/.test(e.message))
  assert.equal((await sql`SELECT count(*)::int AS n FROM pro_edit_jobs`)[0].n, n)
  assert.deepEqual((await chat.listChats(U)).voiceover, { most: 60 })
})
test('what stopped an edit is said in words a person can act on, never as "it failed" when we know why, and never with our own', async () => {
  const { friendly } = await import('./proEditChat')
  const of = (e: string) => friendly(e)
  assert.match(of('None of the clips could be read: python3 exited 1; python3 exited 1'), /Your clips could not be opened/)
  assert.match(of('Error: We could not finish this edit. Nothing is wrong with your video: please try again with a shorter video or fewer clips.'), /^We could not finish this edit\. .*shorter video/)
  assert.match(of('The voiceover plan broke its own rules: shot 3 is not beside shot 2'), /could not be put together this time/)
  assert.match(of('The captions broke their own rules: word 4'), /could not be put together this time/)
  assert.match(of('Another worker took this reading over'), /took too long/)
  assert.match(of('The edit to change is not finished'), /still being made/)
  assert.match(of('ECONNRESET something new'), /Try again; if it fails again, tell us/)
  for (const e of ['None of the clips could be read: python3 exited 1', 'montage.py render: ffmpeg: moov atom not found', 'The voiceover plan broke its own rules: x']) assert.doesNotMatch(of(e), /python|ffmpeg|rules|moov/)
})
test('two changes sent at the same instant from two tabs: one is taken, the other is told to wait; none is lost', opts, async () => {
  // (both were taken, 20 times of 20, and the later one was made from the reel without the other, 26 Dec 2026)
  set({ PRO_EDIT: 'on' })
  const [root] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status, result) VALUES (${V[0]}, ${U}, ${sql.json([V[0]])}, 'done', '{"changeable": true, "editable": true}') RETURNING id`
  await Promise.all([1, 2, 3, 4].map(() => sql`SELECT pg_sleep(0.2)`)) // (connections open, so that the two really meet)
  for (let i = 0; i < 20; i++) {
    await sql`DELETE FROM pro_edit_jobs WHERE parent_id IS NOT NULL`; await sql`DELETE FROM jobs WHERE type = 'pro_edit'`
    const two = await Promise.allSettled([chat.sendChange(U, root.id, 'take out the jet ski'), i % 2 ? chat.sendManual(U, root.id, root.id, { music: { on: false } }) : chat.sendChange(U, root.id, 'make the titles blue')])
    assert.deepEqual(two.map(x => x.status).sort(), ['fulfilled', 'rejected'])
    assert.match(String((two.find(x => x.status === 'rejected') as PromiseRejectedResult).reason.message), /Wait for this edit to finish/)
    assert.equal((await sql`SELECT count(*)::int AS n FROM jobs WHERE type = 'pro_edit'`)[0].n, 1)
  }
})
test('asked which shot a name is for: the pictures come with the question', opts, async () => {
  const which = { name: 'Wat Arun', shots: [{ clip: V[0], shot: 0, what: 'a golden temple' }, { clip: V[1], shot: 0, what: 'a white gate' }], pictures: ['pro_edits/x/which/1.jpg', null] }
  const [r] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status, result) VALUES (${V[0]}, ${U}, ${sql.json([V[0]])}, 'done', ${sql.json({ reply: 'Which one is “Wat Arun”?', which })}) RETURNING id`
  const [m] = (await chat.getChat(U, r.id)).messages
  assert.deepEqual(m.which!.map(w => [w.what, !!w.url?.includes('which/1.jpg')]), [['a golden temple', true], ['a white gate', false]])
  assert.equal(m.who, undefined)
  // (whom to focus on: told apart, and nothing of a face but its picture leaves the server)
  await sql`UPDATE pro_edit_jobs SET result = ${sql.json({ reply: 'Who should I focus on?', which: { ...which, who: [{ id: 'p1', wears: 'white', face: { clip: V[0], x: 0.123 } }] } })} WHERE id = ${r.id}`
  const [w] = (await chat.getChat(U, r.id)).messages; assert.equal(w.who, true); assert.ok(!JSON.stringify(w).includes('0.123'))
})
