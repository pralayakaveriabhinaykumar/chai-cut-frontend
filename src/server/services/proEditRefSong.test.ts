import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
process.env.PRO_EDIT_USERS = 'all'

// REF_FOLLOW: the answer about a reference reel's song goes with the edit, and the plan card's question is shown. A throwaway database with
// the site's own tables, as proEditSong.test.ts:  DATABASE_URL=postgres://…@127.0.0.1:5432/x DB_SSL=off npx tsx --test src/server/services/proEditRefSong.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')
const opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
const ON = { PRO_EDIT: 'on', PRO_BRIEF: 'on', PLAN_MORE: 'on', CHAT_MORE: 'on', TALK_SONG: 'on', REEL_SONG: 'on', SONG_PICKS: 'on', REF_FOLLOW: 'on' }
let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat'), more: typeof import('./proEditMore'), reel: typeof import('./proEditReel'), store: typeof import('./directUploadsR2').r2UploadStore, U = '', V = ''
const WITH = 'The song from your reference reel, without the clips’ own sound', QUESTION = { id: 'ref_song', ask: 'Use the song from your reference reel?', why: '', guess: 0, choices: [{ say: 'Yes, use it', does: '', set: {}, song: 'ref_song' }, { say: 'No, another song', does: '', set: {} }] }
const BRIEF = { understood: 'A day out.', says: [{ label: 'Music', text: WITH }], notes: [], more_shots: 0, plan: { type: 'montage', music: 'lofi', own_sound: 'off' }, seen: [], questions: [QUESTION], ref_song: { with: WITH, without: 'Lofi tea' } }

before(async () => {
  Object.assign(process.env, ON)
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat'); more = await import('./proEditMore'); reel = await import('./proEditReel'); store = (await import('./directUploadsR2')).r2UploadStore
  store.head = (async () => ({ size: 1000 })) as never; (await import('@/lib/r2')).r2.send = (async () => ({})) as never
})
after(async () => { await sql.end({ timeout: 2 }) })
beforeEach(async () => {
  Object.assign(process.env, ON)
  if (!LOCAL) return
  U = (await sql`INSERT INTO users (email) VALUES (${`${Math.random()}@x.test`}) RETURNING id`)[0].id
  V = (await sql`INSERT INTO videos (user_id, source_type, title, status, storage_path) VALUES (${U}, 'upload', 'beach', 'ready', ${`raw/${U}/${Math.random()}.mp4`}) RETURNING id`)[0].id
  const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${V}, 'te') RETURNING id`
  await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t.id}, 'x', 0, 100)`
})
const jobs = (id: string) => sql`SELECT payload FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = ${id} ORDER BY created_at`.then(r => r.map(x => x.payload as Record<string, unknown>))
const ref = (song?: unknown) => ({ key: `pro_edit_refs/${U}/a.mp4`, name: 'reel.mp4', ...(song === undefined ? {} : { song }) })
const start = async (song?: unknown, own?: object) => (await chat.startChat(U, [V], 'calm', undefined, ref(song), own)).id
const ready = async (id: string) => { await sql`UPDATE pro_edit_briefs SET status = 'ready', brief = ${sql.json(BRIEF as never)} WHERE edit_id = ${id}`; await sql`UPDATE pro_edit_jobs SET stage = ${sql.json({ waiting: true })} WHERE id = ${id}` }

test('a yes and a no go with the edit; nothing said is not made up; anything else is nothing', opts, async () => {
  for (const [said, there] of [[true, true], [false, false], [undefined, undefined], ['yes', undefined], [null, undefined]] as const) {
    const [j] = await jobs(await start(said)); assert.equal(j.reference_song, there, String(said)); assert.equal('reference_song' in j, there !== undefined); assert.equal(j.reference_key, ref().key)
  }
  const own = { key: `pro_edit_songs/${U}/00000000-0000-4000-8000-000000000001.mp3`, name: 'mine.mp3' }, [j] = await jobs(await start(true, own)); assert.deepEqual([j.song_key, j.reference_song], [own.key, true])
})
test('switch off: as before, and the page is not told to ask', opts, async () => {
  assert.equal((await chat.listChats(U)).ref_song, true)
  process.env.REF_FOLLOW = ''
  assert.ok(!('ref_song' in await chat.listChats(U))); assert.ok(!('reference_song' in (await jobs(await start(true)))[0]))
})
test('the plan card: asked, answered, and said in the chat; a new plan keeps the first answer', opts, async () => {
  const id = await start(); await ready(id)
  const m = (await chat.getChat(U, id)).messages[0]
  assert.deepEqual([m.brief!.questions[0].id, m.brief!.ref_song, m.brief!.music!.now], ['ref_song', { with: WITH, without: 'Lofi tea' }, WITH])
  await chat.answerBrief(U, id, { choices: { ref_song: 1 } })
  assert.deepEqual((await sql`SELECT answers FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].answers.choices, { ref_song: 1 }); assert.deepEqual((await chat.getChat(U, id)).messages[0].answered, ['Another song, not the one in your reference reel'])
  const two = await start(false); await ready(two); await more.sendMessage(U, two, 'make it 20 seconds')
  assert.equal((await jobs(two)).at(-1)!.reference_song, false)
})
test('a reel to copy added on the plan card: a new plan with it, once; not another\'s, not on an old plan, not when the edit is being made', opts, async () => {
  const id = (await chat.startChat(U, [V], 'in the style of the reference video')).id, no = (w: Promise<unknown>) => w.then(() => null, e => e.status)
  await ready(id); await sql`UPDATE pro_edit_briefs SET brief = brief || '{"ref_ask": "missing"}' WHERE edit_id = ${id}`; assert.equal((await chat.getChat(U, id)).messages[0].brief!.ref_ask, 'missing')
  assert.deepEqual(await Promise.all([reel.addReel(U, id, ref(), 3), reel.addReel(U, id, {}, 0), reel.addReel(U, id, { key: 'pro_edit_refs/other/a.mp4' }, 0)].map(no)), [409, 400, 404])
  await reel.addReel(U, id, ref(true), 0); await reel.addReel(U, id, ref(true), 0)
  const all = await jobs(id), last = all.at(-1)!; assert.deepEqual([all.length, last.reference_key, last.reference_song, last.round, last.ask_first, last.style], [2, ref().key, true, 1, true, 'in the style of the reference video']); assert.equal((await chat.getChat(U, id)).messages[0].briefing, true)
  await ready(id); await chat.answerBrief(U, id, { round: 1, choices: {} }); assert.equal(await no(reel.addReel(U, id, ref(), 1)), 409)
  process.env.REF_FOLLOW = ''; assert.equal(await no(reel.addReel(U, id, ref(), 1)), 404)
})
