import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
process.env.PRO_EDIT_USERS = 'all'

// CHAT_MORE: written at any time in a Pro edit chat. A throwaway database with the site's own tables in it (schema only):
//   createdb cm_x && psql -q -d cm_x -f site.sql && DATABASE_URL=postgres://…@127.0.0.1:5432/cm_x DB_SSL=off npx tsx --test src/server/services/proEditMore.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')
const opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat'), more: typeof import('./proEditMore'), store: typeof import('./directUploadsR2').r2UploadStore
let U = '', V = ''
const BRIEF = { understood: 'A day out.', says: [], notes: [], more_shots: 0, plan: {}, seen: [], questions: [{ id: 'song', ask: 'Which one?', why: '', guess: 0, choices: [{ say: 'Lofi tea', does: '' }, { say: 'Funky house', does: '' }] }] }

before(async () => {
  if (!LOCAL) return
  Object.assign(process.env, { PRO_EDIT: 'on', PRO_BRIEF: 'on', PLAN_MORE: 'on', CHAT_MORE: 'on', TALK_SONG: 'on' })
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat'); more = await import('./proEditMore'); store = (await import('./directUploadsR2')).r2UploadStore
})
after(async () => { if (LOCAL) await sql.end({ timeout: 2 }) })
beforeEach(async () => {
  if (!LOCAL) return
  process.env.CHAT_MORE = 'on'
  U = (await sql`INSERT INTO users (email) VALUES (${`${Math.random()}@x.test`}) RETURNING id`)[0].id
  V = (await sql`INSERT INTO videos (user_id, source_type, title, status, storage_path) VALUES (${U}, 'upload', 'beach', 'ready', ${`raw/${U}/${Math.random()}.mp4`}) RETURNING id`)[0].id
  const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${V}, 'te') RETURNING id`
  await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t.id}, 'x', 0, 100)`
})
const jobs = (id: string) => sql`SELECT payload FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = ${id} ORDER BY created_at`.then(r => r.map(x => x.payload as Record<string, any>))
const said = (id: string) => sql`SELECT id, text, state, why, edit_id, waits_for FROM pro_edit_said WHERE chat_id = ${id} ORDER BY created_at`
const versions = (id: string) => sql`SELECT id, prompt, status FROM pro_edit_jobs WHERE parent_id = ${id} ORDER BY created_at`
const error = (work: Promise<unknown>) => work.then(() => null, (e: { status?: number; message: string }) => e)
/** The worker's part */
const ready = async (id: string, status = 'ready') => {
  await sql`UPDATE pro_edit_briefs SET status = ${status}, brief = ${status === 'ready' ? sql.json(BRIEF as never) : null}, answers = NULL WHERE edit_id = ${id}`
  await sql`UPDATE pro_edit_jobs SET status = 'queued', stage = ${sql.json({ waiting: true })} WHERE id = ${id}`
}
const finish = (id: string, o: { status?: string; result?: object } = {}) => sql`UPDATE pro_edit_jobs SET status = ${o.status ?? 'done'}, stage = NULL, result = ${sql.json({ final_key: 'x.mp4', changeable: true, ...o.result } as never)} WHERE id = ${id}`
const planned = async (prompt = 'calm, 30 seconds') => { const { id } = await chat.startChat(U, [V], prompt); await ready(id); return id }
const making = async () => { const id = await planned(); await chat.answerBrief(U, id, {}); await sql`UPDATE pro_edit_jobs SET status = 'running', stage = ${sql.json({ text: 'Cutting' })} WHERE id = ${id}`; return id }

test('off: a message while something is made is refused as before, and nothing new is in the answer', opts, async () => {
  process.env.CHAT_MORE = 'off'
  const id = await planned()
  assert.match((await error(more.sendMessage(U, id, 'faster')))!.message, /^Wait for this edit to finish/)
  const c = await chat.getChat(U, id)
  assert.deepEqual([Object.keys(c), 'round' in c.messages[0], 'plan_said' in c.messages[0]], [['id', 'messages'], false, false])
  assert.equal((await error(more.sendAgain(U, id, id)))!.status, 404)
})
test('written under the plan: made again, the newest words first, and both messages are shown', opts, async () => {
  const id = await planned()
  await more.sendMessage(U, id, 'faster please', undefined, { choices: { song: 1 } })
  let c = await chat.getChat(U, id), m = c.messages[0]
  assert.deepEqual([c.more, m.briefing, m.replanning, m.prompt, m.plan_said, m.status], [true, true, true, 'calm, 30 seconds', ['faster please'], 'queued'])
  let j = await jobs(id)
  assert.deepEqual([j.length, j[1].ask_first, j[1].round, j[1].style], [2, true, 1, `faster please\n\n${more.EARLIER}\ncalm, 30 seconds`])
  const [b] = await sql`SELECT status, brief, answers FROM pro_edit_briefs WHERE edit_id = ${id}`
  assert.deepEqual([b.status, b.brief.understood, b.answers.choices], ['reading', 'A day out.', { song: 1 }], 'the worker is told of the plan they saw and what they tapped')
  assert.match((await error(chat.answerBrief(U, id, {})))!.message, /making a new plan/)
  // (while it is being made: once more)
  await more.sendMessage(U, id, 'no music')
  j = await jobs(id); assert.deepEqual([j[2].round, j[2].style.split('\n')[0]], [2, 'no music'])
  await ready(id); c = await chat.getChat(U, id); m = c.messages[0]
  assert.deepEqual([m.status, m.round, m.plan_said, m.replanning], ['asking', 2, ['faster please', 'no music'], undefined])
  // (a tab that still shows the first plan)
  assert.match((await error(chat.answerBrief(U, id, { choices: { song: 1 } })))!.message, /plan has changed/)
  await chat.answerBrief(U, id, { round: 2, choices: { song: 1 } })
  j = await jobs(id); assert.deepEqual([j.length, j[3].ask_first, j[3].style], [4, undefined, j[2].style], 'the edit is told all of it')
  assert.deepEqual((await chat.getChat(U, id)).messages[0].answered, ['Funky house'])
})
test('a first edit without a prompt; a plan that failed can be written under, and its button works', opts, async () => {
  const id = await planned('')
  await more.sendMessage(U, id, 'only the beach')
  assert.equal((await jobs(id))[1].style, 'only the beach')
  await ready(id, 'failed')
  const m = (await chat.getChat(U, id)).messages[0]
  assert.deepEqual([m.prompt, m.plan_said, m.brief, m.round], [null, ['only the beach'], null, 1])
  await chat.answerBrief(U, id, { round: 1 }); assert.equal((await jobs(id)).length, 3)
})
test('"sare" and "ok" start the edit with what is tapped; a bare yes to a question does not', opts, async () => {
  const id = await planned()
  assert.match((await error(more.sendMessage(U, id, 'yes')))!.message, /Tap your answer/)
  await more.sendMessage(U, id, 'Sare, cheyyi!', undefined, { choices: { song: 1 } })
  assert.deepEqual([(await sql`SELECT answers FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].answers.choices, (await jobs(id)).length, (await said(id)).length], [{ song: 1 }, 2, 0])
  assert.match((await error(more.sendMessage(U, id, 'ok')))!.message, /being made already/)
  const other = await planned(); await more.sendMessage(U, other, 'faster')
  assert.match((await error(more.sendMessage(U, other, 'ok')))!.message, /not ready yet/)
})
test('Go and a message in one moment: never two edits, never a lost message', opts, async () => {
  const first = { go: 0, message: 0 }
  for (let i = 0; i < 24; i++) {
    const id = await planned(), later = (ms: number) => new Promise(f => setTimeout(f, ms))
    const [went, wrote] = await Promise.all([later(i % 8).then(() => error(chat.answerBrief(U, id, {}))), later(i % 3 ? 0 : 12).then(() => error(more.sendMessage(U, id, 'faster'))), later(i % 8).then(() => error(chat.answerBrief(U, id, {})))])
    first[went ? 'message' : 'go']++
    assert.equal(wrote, null)
    const edits = (await jobs(id)).filter(p => !p.ask_first).length, [s] = await said(id)
    assert.ok(went ? edits === 0 && s.state === 'plan' : edits === 1 && s.state === 'waiting', JSON.stringify([went?.message, edits, s]))
  }
  assert.ok(first.go && first.message, `both were first at times: ${JSON.stringify(first)}`)
})
test('sent twice at once: one new plan. Ten at the most, fewer when the plans have eaten the money', opts, async () => {
  const id = await planned()
  await Promise.all([more.sendMessage(U, id, 'faster'), more.sendMessage(U, id, 'faster')])
  assert.equal((await jobs(id)).length, 2)
  for (let i = 0; i < 9; i++) await more.sendMessage(U, id, `wish ${i}`)
  assert.match((await error(more.sendMessage(U, id, 'one more')))!.message, /as often as it can/)
  const dear = await planned(); await sql`UPDATE pro_edit_jobs SET result = ${sql.json({ cost_micro_usd: more.PLAN_MONEY })} WHERE id = ${dear}`
  await more.sendMessage(U, dear, 'a'); await more.sendMessage(U, dear, 'b')
  assert.equal((await error(more.sendMessage(U, dear, 'c')))!.status, 409)
})
test('a song with a message at the plan goes along; not while a video is made', opts, async () => {
  const id = await planned(), key = `pro_edit_songs/${U}/00000000-0000-4000-8000-000000000001.mp3`, head = store.head
  store.head = (async () => ({ size: 1000 })) as never
  try {
    await more.sendMessage(U, id, '', { key, name: 'mine.mp3' })
    const j = (await jobs(id))[1], m = (await chat.getChat(U, id)).messages[0]
    assert.deepEqual([j.song_key, j.song_name, m.plan_said, m.song?.sent], [key, 'mine.mp3', ['Use my song.'], 'mine.mp3'])
    await more.sendMessage(U, id, 'faster'); assert.equal((await jobs(id))[2].song_key, key, 'and stays')
    const video = await making()
    assert.match((await error(more.sendMessage(U, video, 'with this', { key, name: 'x' })))!.message, /when this video is ready/)
  } finally { store.head = head }
})
test('written while the video is made: kept, joined, sent once by however many copies of the site', opts, async () => {
  const id = await making()
  await more.sendMessage(U, id, 'yellow captions'); await more.sendMessage(U, id, 'yellow captions'); await more.sendMessage(U, id, 'shorter'); await more.sendMessage(U, id, 'no titles')
  const next = (await chat.getChat(U, id)).next!
  assert.deepEqual(next.map(n => [n.text, n.held]), [['yellow captions', false], ['shorter', false], ['no titles', false]])
  await more.takeBack(U, id, next[2].id)
  await more.sweepSaid(); assert.equal((await versions(id)).length, 0)
  await finish(id, { result: { saving: true, changeable: false } })
  await more.sweepSaid(); assert.equal((await versions(id)).length, 0, 'made, and still being saved')
  await finish(id)
  await Promise.all(Array.from({ length: 6 }, () => more.sweepSaid()))
  const v = await versions(id)
  assert.deepEqual(v.map(x => x.prompt), ['yellow captions.\nshorter.'])
  assert.deepEqual((await jobs(v[0].id)).map(j => [j.style, j.parent_id]), [['yellow captions.\nshorter.', id]])
  assert.deepEqual((await said(id)).map(s => [s.state, s.edit_id]), [['sent', v[0].id], ['sent', v[0].id]])
  assert.deepEqual((await chat.getChat(U, id)).next, [])
  assert.equal((await error(more.takeBack(U, id, next[0].id)))!.status, 409)
  // (and again while the change is being made)
  await more.sendMessage(U, id, 'warmer'); await finish(v[0].id); await more.sweepSaid()
  assert.deepEqual((await versions(v[0].id)).map(x => x.prompt), ['warmer'])
})
test('taken back while it is being sent: either it is gone or it is made', opts, async () => {
  for (let i = 0; i < 10; i++) {
    const id = await making(); await more.sendMessage(U, id, 'a'); await more.sendMessage(U, id, 'b'); const [a] = await said(id); await finish(id)
    const [back] = await Promise.all([error(more.takeBack(U, id, a.id)), more.sweepSaid()])
    await more.sweepSaid()
    assert.deepEqual((await versions(id)).map(v => v.prompt), [back ? 'a.\nb.' : 'b'])
  }
})
test('the video failed: kept with the reason; sent again by hand it changes the last finished one', opts, async () => {
  const id = await making(); await more.sendMessage(U, id, 'shorter'); await finish(id, { status: 'failed' }); await more.sweepSaid()
  let [n] = (await chat.getChat(U, id)).next!
  assert.ok(n.held && /could not be made/.test(n.why!))
  await more.sendAgain(U, id, n.id); assert.equal((await chat.getChat(U, id)).next![0].held, true, 'nothing to change')
  const two = await making(); await finish(two); await more.sendMessage(U, two, 'first change')
  const [v] = await versions(two); await more.sendMessage(U, two, 'second'); await finish(v.id, { status: 'failed' }); await more.sweepSaid()
  ;[n] = (await chat.getChat(U, two)).next!; assert.ok(n.held)
  await Promise.all([more.sendAgain(U, two, n.id), more.sendAgain(U, two, n.id)])
  assert.deepEqual((await versions(two)).map(x => x.prompt), ['first change', 'second'])
})
test('held, not sent: a question is open, an edit that cannot be changed, over a day old', opts, async () => {
  const why = async (o: { result?: object }, before?: (id: string) => Promise<unknown>) => { const id = await making(); await more.sendMessage(U, id, 'shorter'); await finish(id, o); await before?.(id); await more.sweepSaid(); assert.equal((await versions(id)).length, 0); return (await chat.getChat(U, id)).next![0].why! }
  assert.match(await why({ result: { talk: { ask: { items: [{ part: 'music', name: 'Music' }] } } } }), /asked you something/)
  assert.match(await why({ result: { which: { shots: [{ what: 'a' }, { what: 'b' }] } } }), /asked you something/)
  assert.match(await why({ result: { changeable: false } }), /start a new chat/)
  assert.match(await why({}, id => sql`UPDATE pro_edit_said SET created_at = now() - interval '2 days' WHERE chat_id = ${id}`), /more than a day/)
})
test('a blocked or deleted account is not worked for; another person sees and touches nothing', opts, async () => {
  const id = await making(); await more.sendMessage(U, id, 'shorter'); const [m] = await said(id); await finish(id)
  await sql`UPDATE users SET deleted_at = now() WHERE id = ${U}`
  await more.sweepSaid(); assert.equal((await versions(id)).length, 0)
  const [other] = await sql`INSERT INTO users (email) VALUES (${`${Math.random()}@y.test`}) RETURNING id`
  assert.equal((await error(more.sendMessage(other.id, id, 'x')))!.status, 404)
  await error(more.takeBack(other.id, id, m.id)); assert.equal((await said(id)).length, 1)
  await sql`DELETE FROM users WHERE id = ${U}`; assert.equal((await said(id)).length, 0)
  const gone = await (async () => { U = other.id; V = (await sql`INSERT INTO videos (user_id, source_type, title, status, storage_path) VALUES (${U}, 'upload', 'b', 'ready', ${`raw/${U}/b.mp4`}) RETURNING id`)[0].id; return making() })()
  await more.sendMessage(U, gone, 'shorter'); await sql`DELETE FROM videos WHERE id = ${V}`; await more.sweepSaid(); assert.equal((await said(gone)).length, 0, 'its clip deleted: the chat goes, and what waited with it')
})
test('long messages: refused with a sentence, never cut; the plan\'s whole prompt has the same limit', opts, async () => {
  const id = await planned('p'.repeat(4000)), video = await making()
  assert.match((await error(more.sendMessage(U, id, 'x'.repeat(6001))))!.message, /6,001 characters/)
  assert.match((await error(more.sendMessage(U, id, 'x'.repeat(3000))))!.message, /Say it shorter/)
  await more.sendMessage(U, video, 'x'.repeat(4000)); assert.equal((await error(more.sendMessage(U, video, 'y'.repeat(4000))))!.status, 400)
  assert.equal((await error(more.sendMessage(U, video, '  ')))!.status, 400)
  process.env.PLAN_MORE = 'off'
  try { assert.match((await error(more.sendMessage(U, video, 'z'.repeat(801))))!.message, /up to 800/) } finally { process.env.PLAN_MORE = 'on' }
})
test('no table of plans (the worker never had them): messages wait for the video', opts, async () => {
  await sql`ALTER TABLE pro_edit_briefs RENAME TO briefs_away`
  try {
    const { id } = await chat.startChat(U, [V], ''); await more.sendMessage(U, id, 'shorter')
    assert.deepEqual((await said(id)).map(s => s.state), ['waiting'])
    await more.makeSaid(sql); await Promise.all([more.makeSaid(sql), more.makeSaid(sql)])
  } finally { await sql`ALTER TABLE briefs_away RENAME TO pro_edit_briefs` }
})

/** Everything that could start or cost something */
const all = async () => JSON.stringify([await sql`SELECT count(*)::int AS n FROM jobs`, await sql`SELECT count(*)::int AS n FROM pro_edit_jobs`])
const asides = async (id: string) => (await chat.getChat(U, id)).messages.flatMap((m, i) => (m.asides ?? []).map(a => [i, a.text, a.answer, a.after, a.below]))
test('"wait" under the plan: one answer, kept, and nothing starts, not even after days', opts, async () => {
  const id = await planned('make the plan and wait for my go'), was = await all(), READY = 'OK, I will wait. Write go when you are ready.'
  await more.sendMessage(U, id, 'wait I will upload my song', undefined, { choices: { song: 1 } }); await more.sendMessage(U, id, 'ఆగు'); await more.sendMessage(U, id, 'ఆగు')
  assert.deepEqual(await asides(id), [[0, 'wait I will upload my song', READY, 0, true], [0, 'ఆగు', READY, 0, true]])
  await sql`UPDATE pro_edit_jobs SET created_at = now() - interval '3 days' WHERE id = ${id}`; await sql`UPDATE pro_edit_briefs SET created_at = now() - interval '3 days' WHERE edit_id = ${id}`; await sql`UPDATE pro_edit_said SET created_at = created_at - interval '2 days' WHERE chat_id = ${id}`
  await more.sweepSaid(); await more.sendWaiting(U, id)
  const c = await chat.getChat(U, id)
  assert.deepEqual([await all(), c.messages[0].status, c.messages[0].round, c.next], [was, 'asking', 0, []])
  // (a wish after it is one; and the plan it is told of has no "wait" in it)
  await more.sendMessage(U, id, 'wait, make it 30 seconds'); await ready(id)
  assert.equal((await jobs(id)).at(-1)!.style, `wait, make it 30 seconds\n\n${more.EARLIER}\nmake the plan and wait for my go`)
  await more.sendMessage(U, id, 'ruko')
  assert.deepEqual((await asides(id)).map(a => [a[1], a[3]]), [['wait I will upload my song', 0], ['ఆగు', 0], ['ruko', 1]])
  await more.sendMessage(U, id, 'seri pannunga', undefined, { round: 1 }); const j = await jobs(id)
  assert.deepEqual([j.length, j[2].ask_first, j[2].style.includes('ruko')], [3, undefined, false])
  assert.deepEqual((await asides(id)).map(a => a[4]), [false, false, false], 'above the video now')
})
test('"wait" while the plan is being made: the plan comes, no video does', opts, async () => {
  const { id } = await chat.startChat(U, [V], 'calm'), was = await all()
  await more.sendMessage(U, id, 'konjam iru')
  assert.match((await asides(id))[0][2] as string, /plan will still appear.*no video is made until you write go/)
  await ready(id); await more.sweepSaid(); assert.equal(await all(), was); assert.equal((await chat.getChat(U, id)).messages[0].status, 'asking')
})
test('"wait" and "stop" while a video is made: the truth, and what was to come next is held until "go"', opts, async () => {
  const id = await making(); await more.sendMessage(U, id, 'stop')
  assert.deepEqual(await asides(id), [[0, 'stop', 'I cannot stop a video once it has started, so this one will be finished. After it I make nothing until you ask.', 0, true]])
  await more.sendMessage(U, id, 'shorter'); await more.sendMessage(U, id, 'yellow captions'); await more.sendMessage(U, id, 'aagu')
  assert.match((await asides(id))[1][2] as string, /What you asked for next waits too/)
  await finish(id); await more.sweepSaid(); assert.equal((await versions(id)).length, 0)
  assert.deepEqual((await chat.getChat(U, id)).next!.map(n => [n.text, n.held, n.why]), [['shorter', true, 'You asked me to wait. Write go when you want this.'], ['yellow captions', true, 'You asked me to wait. Write go when you want this.']])
  await more.sendMessage(U, id, 'theek hai'); assert.deepEqual((await versions(id)).map(v => v.prompt), ['shorter.\nyellow captions.'])
  assert.deepEqual((await asides(id)).map(a => [a[0], a[4]]), [[0, false], [0, false]])
  // ("go" while it is still being made: they are next again)
  const two = await making(); await more.sendMessage(U, two, 'shorter'); await more.sendMessage(U, two, 'wait'); await more.sendMessage(U, two, 'go')
  assert.equal((await chat.getChat(U, two)).next![0].held, false); await finish(two); await more.sweepSaid(); assert.equal((await versions(two)).length, 1)
})
test('"wait" and "go" on a finished video make no new version; an answer to a question does', opts, async () => {
  const id = await making(); await finish(id); const was = await all()
  await more.sendMessage(U, id, 'wait'); await more.sendMessage(U, id, 'ok'); assert.equal(await all(), was)
  assert.deepEqual((await asides(id)).map(a => a[2]), ['OK, I will wait. Nothing is being made. Tell me when you want a change.', 'Nothing is waiting to be made. Tell me what to change in your video.'])
  await more.sendMessage(U, id, 'shorter'); const [v] = await versions(id); await finish(v.id, { result: { reply: 'Shall I take the song out?' } })
  await more.sendMessage(U, id, 'wait'); assert.deepEqual((await asides(id)).at(-1)!.slice(0, 2), [1, 'wait'])
  await more.sendMessage(U, id, 'ok'); assert.equal((await versions(v.id)).length, 1)
})
test('"wait" and the sweep in one moment: made and said so, or held', opts, async () => {
  for (let i = 0; i < 12; i++) {
    const id = await making(); await more.sendMessage(U, id, 'shorter'); await finish(id)
    await Promise.all([new Promise(f => setTimeout(f, i % 6)).then(() => more.sendMessage(U, id, 'wait')), more.sweepSaid()]); await more.sweepSaid()
    const n = (await versions(id)).length, a = (await asides(id))[0][2] as string
    assert.match(a, n ? /cannot stop/ : /waits too/)
  }
})
test('"go" and "wait" beside a song; only "wait" starts no chat; off: as before', opts, async () => {
  const id = await planned(), key = `pro_edit_songs/${U}/00000000-0000-4000-8000-000000000001.mp3`, head = store.head
  store.head = (async () => ({ size: 1000 })) as never
  try {
    await more.sendMessage(U, id, 'wait', { key, name: 'a.mp3' }); assert.equal((await jobs(id)).length, 1); assert.match((await asides(id))[0][2] as string, /song is not sent yet/)
    await more.sendMessage(U, id, 'go', { key, name: 'a.mp3' }); assert.deepEqual([(await jobs(id))[1].style.split('\n')[0], (await jobs(id))[1].song_key], ['Use my song.', key])
  } finally { store.head = head }
  assert.match(more.waitsFirst('ruko')!, /Nothing is sent yet/); assert.equal(more.waitsFirst('make the plan and wait for my go'), null)
  process.env.CHAT_MORE = 'off'
  assert.equal(more.waitsFirst('wait'), null); assert.equal('asides' in (await chat.getChat(U, id)).messages[0], false)
})
