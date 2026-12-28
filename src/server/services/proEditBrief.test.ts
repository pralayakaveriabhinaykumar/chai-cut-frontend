import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// The brief in the Pro edit chat. A throwaway Postgres (it makes its own stand-in tables, so never the site's):
//   DATABASE_URL=postgres://postgres@127.0.0.1:55482/web DB_SSL=off npx tsx --test src/server/services/proEditBrief.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')
const opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) process.env[k] ??= 'http://127.0.0.1:1'
const U = '00000000-0000-0000-0000-0000000000a1', U2 = '00000000-0000-0000-0000-0000000000a2', V = '00000000-0000-0000-0000-0000000000b1'
let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat'), one: typeof import('./proEdit')

const BRIEF = {
  understood: 'A day out.', says: [{ label: 'Length', text: 'About 20 seconds' }], notes: [], more_shots: 0, by: 'model', plan: {},
  seen: [{ shot: 'c1s1', clip: V, ms: 500, line: 'People play.' }, { shot: 'c1s2', clip: V, ms: 900, line: 'A temple.', doubt: { field: 'place', is: 'temple', near: ['beach'], options: ['beach', 'temple'] } }],
  questions: [{ id: 'main', ask: 'Who is the main person?', why: '', guess: 0, choices: [{ say: 'Seen for 9 seconds', does: '', set: { main: 'p1' }, person: 'p1' }, { say: 'Everyone equally', does: '', set: { main: null } }] },
    { id: 'song', ask: 'Which one?', why: '', guess: 0, choices: [{ say: 'Lofi tea', does: '', set: {}, song: 'lofi-tea' }, { say: 'Funky house', does: '', set: {}, song: 'funky-house' }] }],
}
before(async () => {
  if (!LOCAL) return
  process.env.PRO_EDIT = 'on'
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat'); one = await import('./proEdit')
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY, user_id uuid, title text, status text, duration_ms int, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcript_words (transcript_id uuid, word text)`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, result jsonb, error text, created_at timestamptz DEFAULT now())`
  await sql`INSERT INTO users VALUES (${U}), (${U2})`
  await sql`INSERT INTO videos VALUES (${V}, ${U}, 'beach', 'ready', 9000)`
  const [t] = await sql`INSERT INTO transcripts (video_id, language) VALUES (${V}, 'te') RETURNING id`
  for (let i = 0; i < 6; i++) await sql`INSERT INTO transcript_words VALUES (${t.id}, 'x')`
})
after(async () => { if (LOCAL) await sql.end({ timeout: 2 }) })
const table = () => sql`CREATE TABLE IF NOT EXISTS pro_edit_briefs (edit_id uuid PRIMARY KEY, user_id uuid, status text DEFAULT 'reading', start jsonb, graph_id uuid, brief jsonb, media jsonb, answers jsonb, decided jsonb, error text, created_at timestamptz DEFAULT now(), answered_at timestamptz)`
const jobs = (id: string) => sql`SELECT payload FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = ${id} ORDER BY created_at`.then(r => r.map(x => x.payload as Record<string, unknown>))
const on = async <T>(work: () => Promise<T>) => { process.env.PRO_BRIEF = 'on'; try { return await work() } finally { delete process.env.PRO_BRIEF } }
/** The worker's part: the brief is there and the edit waits */
const ready = async (id: string, status = 'ready') => {
  await sql`UPDATE pro_edit_briefs SET status = ${status}, brief = ${status === 'ready' ? sql.json(BRIEF as never) : null}, media = ${sql.json({ c1s1: 'pro_edits/x/brief/c1s1.jpg', p1: 'pro_edits/x/brief/p1.jpg', 'lofi-tea': 'pro_edits/x/brief/lofi-tea.mp3' })} WHERE edit_id = ${id}`
  await sql`UPDATE pro_edit_jobs SET status = 'queued', stage = ${sql.json({ text: 'Waiting for your answer', waiting: true })} WHERE id = ${id}`
}
const contact = { handle: '@us' }

test('the question about a voiceover is asked in the chat, and the answer goes back to the worker', opts, async () => {
  await table()
  process.env.VOICEOVER = 'on'
  try {
    const { id } = await on(() => chat.startChat(U, [V], '')), q = { id: 'voiceover', ask: 'Is “me.mp4” your voiceover?', why: 'It is the only clip where someone talks.', guess: 0, choices: [{ say: 'Yes, lay the shots over it', does: 'The voice leads', set: { voiceover: 'c1' } }, { say: 'No, it is one of the clips', does: 'Edited as usual', set: { voiceover: null } }] }
    await ready(id)
    await sql`UPDATE pro_edit_briefs SET brief = ${sql.json({ ...BRIEF, questions: [q] } as never)} WHERE edit_id = ${id}`
    const m = (await on(() => chat.getChat(U, id))).messages[0]
    assert.deepEqual([m.status, m.brief!.questions[0].ask, m.brief!.questions[0].choices.map(c => c.say)], ['asking', q.ask, q.choices.map(c => c.say)])
    await chat.answerBrief(U, id, { choices: { voiceover: 1 } })
    assert.deepEqual((await sql`SELECT answers FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].answers.choices, { voiceover: 1 })
    assert.equal((await jobs(id)).length, 2)
  } finally { delete process.env.VOICEOVER; await sql`DROP TABLE pro_edit_briefs` }
})

test('the first time they are asked who someone is they are told it is remembered and where to clear it; not again, until it was cleared', opts, async () => {
  await table()
  try {
    const { REMEMBERED } = await import('./people'), ask = async (b: unknown = BRIEF) => { const { id } = await on(() => chat.startChat(U, [V], '')); await ready(id); await sql`UPDATE pro_edit_briefs SET brief = ${sql.json(b as never)} WHERE edit_id = ${id}`; return { id, told: async () => (await on(() => chat.getChat(U, id))).messages[0].brief!.remembered } }
    const none = await ask({ ...BRIEF, questions: BRIEF.questions.slice(1) }), first = await ask()
    assert.deepEqual([await none.told(), await first.told(), await first.told()], [undefined, REMEMBERED, REMEMBERED], 'only where it asks, and still there when the page is opened again')
    assert.equal(REMEMBERED, 'We remember the people in your videos so your next edit is faster. You can clear this any time in settings.')
    await chat.answerBrief(U, first.id, { choices: { main: 0 } })
    const second = await ask(); assert.equal(await second.told(), undefined, 'told once')
    // (somebody is remembered, from a plan long cleared)
    await sql`DELETE FROM pro_edit_briefs WHERE edit_id = ${first.id}`; await sql`CREATE TABLE footage_people (user_id uuid, name text)`; await sql`INSERT INTO footage_people VALUES (${U}, 'Priya')`
    assert.equal(await second.told(), undefined)
    await sql`DELETE FROM footage_people`; assert.equal(await second.told(), REMEMBERED, 'cleared: asked anew, told anew')
  } finally { await sql`DROP TABLE IF EXISTS pro_edit_briefs, footage_people` }
})
test('switch off: the edit starts at once, its job as it always was', opts, async () => {
  const { id } = await chat.startChat(U, [V], 'calm', contact), [m] = (await chat.getChat(U, id)).messages
  assert.deepEqual(await jobs(id), [{ pro_edit_job_id: id, video_id: V, user_id: U, language: 'Telugu', about: 'Telugu, one speaker talking to camera: beach', style: 'calm', contact }])
  assert.deepEqual([m.status, m.briefing, m.brief, m.stage], ['queued', undefined, undefined, null])
})
test('switch on but the worker never had it: the edit starts at once', opts, async () => {
  const { id } = await on(() => chat.startChat(U, [V], ''))
  assert.equal((await jobs(id))[0].ask_first, undefined)
  assert.equal((await on(() => chat.getChat(U, id))).messages[0].status, 'queued')
  await assert.rejects(chat.answerBrief(U, id, {}), { status: 404 })
})
test('switch on: watched first; the brief is shown; the edit starts when answered, once', opts, async () => {
  await table()
  assert.equal((await jobs((await chat.startChat(U, [V], '')).id))[0].ask_first, undefined, 'the table there, the switch off')
  const { id } = await on(() => chat.startChat(U, [V], 'calm', contact)), get = async () => (await on(() => chat.getChat(U, id))).messages[0]
  assert.deepEqual((await jobs(id)).map(j => j.ask_first), [true])
  assert.deepEqual([(await get()).status, (await get()).briefing], ['queued', true])
  await assert.rejects(chat.answerBrief(U, id, {}), { status: 409 })
  await ready(id)
  const m = await get()
  assert.deepEqual([m.status, m.brief!.understood, m.brief!.seen.length], ['asking', 'A day out.', 2])
  assert.match(m.brief!.seen[0].url!, /c1s1\.jpg\?.*Signature/)
  assert.equal(m.brief!.seen[1].url, null, 'a picture that could not be made')
  assert.match(m.brief!.questions[1].choices[0].song_url!, /lofi-tea\.mp3/)
  assert.ok(!JSON.stringify(m.brief).includes('"set"'), 'what a choice does to the plan stays with the worker')
  assert.equal((await jobs(id)).length, 1, 'nothing starts by itself')
  await assert.rejects(chat.answerBrief(U2, id, {}), { status: 404 })
  const answer = { choices: { main: 1, song: 7, other: 0 }, fixes: [{ shot: 'c1s2', field: 'place', value: 'beach' }, { shot: 'c1s1', field: 'place', value: 'beach' }], names: { p1: '  Ravi ', p9: 'X' } }
  await Promise.all([chat.answerBrief(U, id, answer), chat.answerBrief(U, id, answer)])
  await chat.answerBrief(U, id, {})
  const all = await jobs(id), [row] = await sql`SELECT answers FROM pro_edit_briefs WHERE edit_id = ${id}`
  assert.equal(all.length, 2, 'tapped three times, one edit')
  assert.deepEqual([all[1].ask_first, all[1].style, all[1].contact], [undefined, 'calm', contact])
  assert.deepEqual(row.answers, { choices: { main: 1 }, fixes: [{ shot: 'c1s2', field: 'place', value: 'beach' }], names: { p1: 'Ravi' } })
  const now = await get()
  assert.deepEqual([now.status, now.answered, now.brief], ['queued', ['Everyone equally'], undefined])
})
test('one tap with nothing answered goes with the plan; clips that could not be watched still get their edit', opts, async () => {
  for (const status of ['ready', 'failed']) {
    const { id } = await on(() => chat.startChat(U, [V], ''))
    await ready(id, status)
    const m = (await on(() => chat.getChat(U, id))).messages[0]
    assert.deepEqual([m.status, !!m.brief], ['asking', status === 'ready'])
    await chat.answerBrief(U, id, null)
    assert.equal((await jobs(id)).length, 2)
  }
})
test('the switch goes off while someone is being asked: they are still shown it, and can answer', opts, async () => {
  const { id } = await on(() => chat.startChat(U, [V], ''))
  await ready(id)
  assert.equal((await chat.getChat(U, id)).messages[0].status, 'asking')
  await chat.answerBrief(U, id, {})
  assert.equal((await jobs(id)).length, 2)
})
test('a brief left unanswered does not stop another edit of that video', opts, async () => {
  await sql`UPDATE pro_edit_jobs SET status = 'done' WHERE status IN ('queued', 'running')`
  const { id } = await on(() => chat.startChat(U, [V], ''))
  await assert.rejects(one.startProEdit(U, V), { status: 409 }, 'its clips are being watched')
  await ready(id)
  assert.equal((await one.startProEdit(U, V)).status, 'queued')
})
test('an upload is handed over to be read ahead once, only its owner\'s, and only where that is on', opts, async () => {
  const waiting = () => sql`SELECT payload FROM jobs WHERE payload->>'ahead' = 'true'`.then(r => r.map(x => x.payload))
  await table(); assert.equal(await on(() => one.readAhead(U, V)), false, 'its own switch is off')
  process.env.READ_AHEAD = 'on'
  try {
    assert.deepEqual([await one.readAhead(U, V), await on(() => one.readAhead(U2, V)), await on(() => one.readAhead(U, 'x')), await on(() => one.readAhead(U, V)), await on(() => one.readAhead(U, V))], [false, false, false, true, false])
    assert.deepEqual(await waiting(), [{ ahead: true, video_id: V, user_id: U }])
    // (what is said in it is read too, by the job that makes the file ready)
    const V3 = '00000000-0000-0000-0000-0000000000b3'; await sql`INSERT INTO videos VALUES (${V3}, ${U}, 'voice', 'ready', 9000)`
    await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: V3 })}, 'queued')`
    assert.equal(await on(() => chat.uploadIn(U, V3)), true); assert.equal((await sql`SELECT payload FROM jobs WHERE type = 'transcribe' AND payload->>'video_id' = ${V3}`)[0].payload.transcribe_full, true)
  } finally { delete process.env.READ_AHEAD; await sql`DELETE FROM jobs WHERE payload->>'ahead' = 'true'`; await sql`DROP TABLE IF EXISTS pro_edit_briefs` }
})
