import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
process.env.PRO_EDIT_USERS = 'all'

// SONG_PICKS: the plan card's Music part, and a song put into the plan without a new one. A throwaway database with the site's own tables
// in it, as proEditMore.test.ts:  DATABASE_URL=postgres://…@127.0.0.1:5432/x DB_SSL=off npx tsx --test src/server/services/proEditSong.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')
const opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
const ON = { PRO_EDIT: 'on', PRO_BRIEF: 'on', PLAN_MORE: 'on', CHAT_MORE: 'on', TALK_SONG: 'on', REEL_SONG: 'on', SONG_PICKS: 'on' }
let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat'), more: typeof import('./proEditMore'), song: typeof import('./proEditSong'), pure: typeof import('./planMusic'), store: typeof import('./directUploadsR2').r2UploadStore
let U = '', V = '', n = 0
const removed: string[] = []
const TUNES = { language: 'telugu', asked_at: '2026-12-31', picks: [{ title: 'Song A', by: 'Singer A', film: 'Film A', why: 'Fast, like your cuts.', url: 'https://x.test/a.mp3' }, { title: '', by: 'nobody', why: '' }, { title: 'Song B', by: 'Singer B', why: 'Warm.' }] }
const BRIEF = { understood: 'A day out.', says: [{ label: 'Length', text: 'About 20 seconds' }, { label: 'Music', text: 'Lofi tea (lofi, calm), without the clips’ own sound' }], notes: [], more_shots: 0, plan: { type: 'montage', music: 'lofi', own_sound: 'off' }, seen: [], tunes: TUNES,
  questions: [{ id: 'song', ask: 'Which one?', why: '', guess: 0, choices: [{ say: 'Lofi tea', does: '', set: {} }, { say: 'Funky house', does: '', set: {} }] }] }

before(async () => {
  Object.assign(process.env, ON)
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat'); more = await import('./proEditMore'); song = await import('./proEditSong'); pure = await import('./planMusic'); store = (await import('./directUploadsR2')).r2UploadStore
  store.head = (async () => ({ size: 1000 })) as never; store.remove = (async (k: string) => { removed.push(k) }) as never
})
after(async () => { await sql.end({ timeout: 2 }) })
beforeEach(async () => {
  Object.assign(process.env, ON); removed.length = 0
  if (!LOCAL) return
  U = (await sql`INSERT INTO users (email) VALUES (${`${Math.random()}@x.test`}) RETURNING id`)[0].id
  V = (await sql`INSERT INTO videos (user_id, source_type, title, status, storage_path) VALUES (${U}, 'upload', 'beach', 'ready', ${`raw/${U}/${Math.random()}.mp4`}) RETURNING id`)[0].id
  const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${V}, 'te') RETURNING id`
  await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t.id}, 'x', 0, 100)`
})
const jobs = (id: string) => sql`SELECT payload FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = ${id} ORDER BY created_at`.then(r => r.map(x => x.payload as Record<string, any>))
const error = (work: Promise<unknown>) => work.then(() => null, (e: { status?: number; message: string }) => e)
const ready = async (id: string, brief: object | null = BRIEF) => {
  await sql`UPDATE pro_edit_briefs SET status = ${brief ? 'ready' : 'failed'}, brief = ${brief ? sql.json(brief as never) : null}, answers = NULL WHERE edit_id = ${id}`
  await sql`UPDATE pro_edit_jobs SET status = 'queued', stage = ${sql.json({ waiting: true })} WHERE id = ${id}`
}
const planned = async (prompt = 'calm', brief: object = BRIEF) => { const { id } = await chat.startChat(U, [V], prompt); await ready(id, brief); return id }
const mine = (name = 'Naa paata.mp3') => ({ key: `pro_edit_songs/${U}/00000000-0000-4000-8000-${String(++n).padStart(12, '0')}.mp3`, name })
const shown = async (id: string) => (await chat.getChat(U, id)).messages[0]

test('what the card is told: the three names, what plays with nothing added; nothing that plays or links', () => {
  const m = pure.planMusic(BRIEF, {})!
  assert.deepEqual([m.plays, m.song, m.now, m.tunes], ['beat', null, BRIEF.says[1].text, [{ title: 'Song A', by: 'Singer A', film: 'Film A', why: 'Fast, like your cuts.' }, { title: 'Song B', by: 'Singer B', film: undefined, why: 'Warm.' }]])
  assert.doesNotMatch(JSON.stringify(m), /https?:/)
  for (const tunes of [undefined, null, {}, { picks: 'x' }, { picks: [null, 3] }]) assert.deepEqual(pure.planMusic({ ...BRIEF, tunes: tunes as never }, {})!.tunes, [])
  assert.equal(pure.planMusic(undefined, {}), undefined); assert.equal(pure.planMusic({ ...BRIEF, plan: {} }, {}), undefined, 'a plan that does not say its kind')
})
test('each kind of edit keeps its way; off, or a switch it needs off: no such part', () => {
  const of = (type: string, more: object = {}) => pure.playsIn({ type, music: 'upbeat', own_sound: 'under', ...more })
  assert.deepEqual(['montage', 'talking head', 'voiceover with footage', 'tutorial or screen recording', 'vlog'].map(t => of(t)), ['beat', 'voice', 'voice', 'voice', 'voice'])
  assert.deepEqual([of('dance or performance', { music: 'none', own_sound: 'leads' }), of('dance or performance'), of('product, food or place'), of('product, food or place', { own_sound: 'leads' })], ['dance', 'beat', 'beat', 'voice'])
  process.env.REEL_SONG = 'off'; assert.deepEqual([of('montage'), of('talking head')], [null, 'voice'])
  for (const k of ['SONG_PICKS', 'TALK_SONG', 'PRO_BRIEF', 'PRO_EDIT']) { Object.assign(process.env, ON); process.env[k] = 'off'; assert.equal(pure.planMusic(BRIEF, {}), undefined, k) }
})
test('their song in the plan: the worker\'s own line, how it fits, and one put in on the card is judged when the worker has heard it', () => {
  const with_ = { ...BRIEF, says: [{ label: 'Music', text: 'Your song “naa paata”, without the clips’ own sound' }], song_fit: { ok: false, line: 'It is slower than your clips.', try: 'A faster one would lift it.' } }, start = { song_key: 'k', song_name: 'naa paata.mp3' }
  assert.deepEqual(pure.planMusic(with_, start)!.song, { name: 'naa paata.mp3', line: with_.says[0].text, fit: { line: 'It is slower than your clips.', try: 'A faster one would lift it.' } })
  const card = (more: object = {}) => pure.planMusic({ ...with_, song_changed: true, ...more }, start)!.song
  assert.deepEqual(card(), { name: 'naa paata.mp3', line: 'Your reel is cut to its beat.', fit: with_.song_fit && { line: with_.song_fit.line, try: with_.song_fit.try } })
  assert.deepEqual(card({ song_fit: undefined }), { name: 'naa paata.mp3', line: 'Your reel is cut to its beat.', hearing: true })
  for (const type of ['talking head', 'tutorial or screen recording']) assert.deepEqual(card({ song_fit: undefined, plan: { type } }), { name: 'naa paata.mp3', line: 'It plays low, under what is said.' }, 'no word comes for these')
  assert.equal(card({ plan: { type: 'vlog', music: 'none', own_sound: 'leads' } })!.line, 'It plays low, under what is said.')
  assert.deepEqual(pure.planMusic(BRIEF, start)!.tunes, [], 'no other songs beside theirs')
  assert.equal(pure.planMusic(with_, {})!.now, 'Lofi music from our library', 'taken out again')
})
test('put into the plan that waits: no new plan, one job that only listens; Go hands it to the worker with everything else', opts, async () => {
  const id = await planned(), s = mine()
  await sql`UPDATE pro_edit_briefs SET brief = brief || '{"song_fit": {"line": "old"}}' WHERE edit_id = ${id}`
  await song.setPlanSong(U, id, s, 0)
  const m = await shown(id)
  const [heard] = (await jobs(id)).slice(1), [{ start }] = await sql`SELECT start FROM pro_edit_briefs WHERE edit_id = ${id}`
  assert.deepEqual([(await jobs(id)).length, m.status, m.brief!.music!.song, m.song?.sent, m.plan_said, m.prompt], [2, 'asking', { name: s.name, line: 'Your reel is cut to its beat.', hearing: true }, s.name, undefined, 'calm'])
  assert.deepEqual(heard, { ...start, ask_first: true, song_fit: true }, 'the worker\'s songOnCard')
  assert.deepEqual(await song.planSongFit(U, id), { fit: null, hearing: true })
  await sql`UPDATE pro_edit_briefs SET brief = brief || ${sql.json({ song_fit: { ok: false, line: 'Slow.', try: 'Faster.' } })} WHERE edit_id = ${id}`
  assert.deepEqual([await song.planSongFit(U, id), (await shown(id)).brief!.music!.song!.fit], [{ fit: { line: 'Slow.', try: 'Faster.' }, hearing: false }, { line: 'Slow.', try: 'Faster.' }])
  await song.setPlanSong(U, id, s, 0); assert.deepEqual([(await jobs(id)).length, (await song.planSongFit(U, id)).fit?.line], [2, 'Slow.'], 'sent twice: heard once')
  await chat.answerBrief(U, id, {})
  const j = (await jobs(id)).filter(p => !p.song_fit)
  assert.deepEqual(j[1], Object.fromEntries(Object.entries({ ...j[0], style: `Use my song.\n\n${more.EARLIER}\ncalm`, song_key: s.key, song_name: s.name }).filter(([k]) => k !== 'ask_first')))
  assert.equal((await error(song.setPlanSong(U, id, mine(), 0)))!.status, 409, 'being made already')
})
test('changed and taken out: the upload that is not used goes, and the edit has the music of the plan', opts, async () => {
  const id = await planned(), a = mine('a.mp3'), b = mine('b.mp3')
  await song.setPlanSong(U, id, a, 0); await song.setPlanSong(U, id, a, 0); assert.deepEqual(removed, [], 'sent twice: kept')
  await song.setPlanSong(U, id, b, 0); assert.deepEqual(removed, [a.key])
  await song.setPlanSong(U, id, null, 0); assert.deepEqual(removed, [a.key, b.key])
  const m = await shown(id); assert.deepEqual([m.brief!.music!.song, m.song, m.brief!.music!.now, m.brief!.music!.tunes.length], [null, undefined, BRIEF.says[1].text, 2])
  await chat.answerBrief(U, id, { choices: { song: 1 } })
  assert.deepEqual(['song_key' in (await jobs(id)).at(-1)!, (await shown(id)).answered], [false, ['Funky house']])
})
test('a new plan keeps the song; one taken out is not asked for in it', opts, async () => {
  const id = await planned(), s = mine()
  await song.setPlanSong(U, id, s, 0); await more.sendMessage(U, id, 'faster')
  const plans = async () => (await jobs(id)).filter(p => !p.song_fit)
  let j = await plans(); assert.deepEqual([j[1].song_key, j[1].style, 'song_fit' in j[1]], [s.key, `faster\n\n${more.EARLIER}\nUse my song.\n\n${more.EARLIER}\ncalm`, false])
  assert.match((await error(song.setPlanSong(U, id, mine(), 1)))!.message, /new plan/)
  await ready(id); assert.match((await error(song.setPlanSong(U, id, mine(), 0)))!.message, /plan has changed/)
  await song.setPlanSong(U, id, null, 1); await more.sendMessage(U, id, '', mine()); await ready(id)
  await song.setPlanSong(U, id, null, 2); await more.sendMessage(U, id, 'warmer')
  j = await plans(); assert.deepEqual([j[2].style.split('\n')[0], j[3].style, 'song_key' in j[3]], ['Use my song.', `warmer\n\n${more.EARLIER}\nfaster\n\n${more.EARLIER}\ncalm`, false])
})
test('over what they dance to: said to the worker in words, for the edit and for a new plan', opts, async () => {
  const dance = { ...BRIEF, plan: { type: 'dance or performance', music: 'none', own_sound: 'leads' }, questions: [] }, id = await planned('', dance), start = async () => (await sql`SELECT start FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].start
  await song.setPlanSong(U, id, mine(), 0); assert.equal((await start()).style, 'Use my song.')
  await more.sendMessage(U, id, 'warm colours'); assert.equal((await start()).style, `warm colours\n\n${more.EARLIER}\nUse my song.`)
  await ready(id, dance); await song.setPlanSong(U, id, null, 1); assert.equal((await start()).style, 'warm colours')
})
test('where someone talks: no word on how it suits is asked for; with nothing typed the look stays the edit\'s own, and our words are never shown as theirs', opts, async () => {
  const talk = { ...BRIEF, plan: { type: 'talking head', music: 'minimal', own_sound: 'leads' }, questions: [] }, start = async (id: string) => (await sql`SELECT start FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].start
  const quiet = await planned('', talk), typed = await planned('calm', talk), steps = await planned('', { ...talk, plan: { type: 'tutorial or screen recording' } }), reel = await planned('')
  for (const id of [quiet, typed, steps, reel]) await song.setPlanSong(U, id, mine(), 0)
  assert.deepEqual([(await start(quiet)).style, (await start(typed)).style, (await jobs(quiet)).length, (await jobs(typed)).length, (await jobs(steps)).length, (await jobs(reel)).length], [undefined, `Use my song.\n\n${more.EARLIER}\ncalm`, 1, 1, 1, 2])
  assert.equal((await start(reel)).style, 'Use my song.')
  for (const CHAT_MORE of ['on', 'off']) { process.env.CHAT_MORE = CHAT_MORE; assert.equal((await shown(reel)).prompt, null) }
})
test('Go and a song in one moment: the song is in the edit, or its sender is told', opts, async () => {
  const seen = new Set<boolean>()
  for (let i = 0; i < 16; i++) {
    const id = await planned(), s = mine(), late = (ms: number) => new Promise(f => setTimeout(f, ms))
    const [, no] = await Promise.all([late(i % 5).then(() => chat.answerBrief(U, id, {})), late(i % 4 * 2).then(() => error(song.setPlanSong(U, id, s, 0)))])
    const j = await jobs(id); seen.add(!no)
    assert.deepEqual([j.filter(p => !p.ask_first).length, j.find(p => !p.ask_first)!.song_key ?? null, j.filter(p => p.song_fit).length], [1, no ? null : s.key, no ? 0 : 1])
  }
  console.log('song in time and too late were both seen:', seen.size === 2)
})
test('refused: another person, their file, no song, a vlog, a plan that failed, the switch off', opts, async () => {
  const id = await planned(), s = mine(), [o] = await sql`INSERT INTO users (email) VALUES (${`${Math.random()}@y.test`}) RETURNING id`
  assert.equal((await error(song.setPlanSong(o.id, id, { key: `pro_edit_songs/${o.id}/00000000-0000-4000-8000-000000000001.mp3`, name: 'x' }, 0)))!.status, 404)
  assert.equal((await error(song.setPlanSong(U, id, { key: `pro_edit_songs/${o.id}/00000000-0000-4000-8000-000000000001.mp3` }, 0)))!.status, 404)
  assert.equal((await error(song.setPlanSong(U, id, {}, 0)))!.status, 404); assert.equal((await error(song.setPlanSong(U, 'x', s, 0)))!.status, 404)
  assert.match((await error(song.setPlanSong(U, await planned('', { ...BRIEF, plan: {} }), s, 0)))!.message, /keeps the sound/); assert.equal((await error(song.planSongFit(o.id, id)))!.status, 404)
  const failed = await planned(); await ready(failed, null); assert.equal((await error(song.setPlanSong(U, failed, s, 0)))!.status, 409); assert.equal((await shown(failed)).brief, null)
  process.env.SONG_PICKS = 'off'
  assert.deepEqual([(await error(song.setPlanSong(U, id, s, 0)))!.status, (await error(song.planSongFit(U, id)))!.status, (await jobs(id)).length], [404, 404, 1], 'and no job for a worker that may not know it'); const b = (await shown(id)).brief!
  assert.deepEqual([Object.keys(b).sort(), b.says.length, b.questions.length], [['more_shots', 'notes', 'questions', 'says', 'seen', 'understood'], 2, 1], 'off: the card as it was')
})
