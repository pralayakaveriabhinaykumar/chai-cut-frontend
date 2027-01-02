import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
process.env.PRO_EDIT_USERS = 'all'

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

test('what to highlight: its pictures are shown, what is tapped goes to the worker and stands in the chat', opts, async () => {
  await table()
  try {
    const { id } = await on(() => chat.startChat(U, [V], '')), q = { id: 'highlight', ask: 'What should I highlight?', why: '', guess: 2, picked: ['c1s1'], choices: [{ say: 'The waves', does: '', set: {}, shot: 'c1s1', pic: 'c1s1' }, { say: 'The temple', does: '', set: {}, shot: 'c1s2', pic: 'c1s2h900' }, { say: 'You choose', does: '', set: {} }] }
    await ready(id)
    await sql`UPDATE pro_edit_briefs SET brief = ${sql.json({ ...BRIEF, questions: [q] } as never)} WHERE edit_id = ${id}`
    const shown = (await on(() => chat.getChat(U, id))).messages[0].brief!.questions[0]
    assert.deepEqual([shown.picked, shown.choices.map(c => c.shot), shown.choices.map(c => !!c.url)], [['c1s1'], ['c1s1', 'c1s2', undefined], [true, false, false]])
    await chat.answerBrief(U, id, { highlight: ['c1s2', 'c9s9'] })
    assert.deepEqual((await sql`SELECT answers FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].answers, { choices: {}, fixes: [], names: {}, highlight: ['c1s2'] })
    assert.deepEqual((await on(() => chat.getChat(U, id))).messages[0].answered, ['The temple'])
  } finally { await sql`DROP TABLE pro_edit_briefs` }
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
test('they asked for one person and did not say whom: nothing starts before a face, or nobody in particular, is tapped', opts, async () => {
  const { id } = await on(() => chat.startChat(U, [V], 'i want to focus on one person')); await ready(id)
  await sql`UPDATE pro_edit_briefs SET brief = ${sql.json({ ...BRIEF, questions: [{ ...BRIEF.questions[0], ask: 'Who should I focus on?', must: true }, BRIEF.questions[1]] } as never)} WHERE edit_id = ${id}`
  assert.deepEqual((await on(() => chat.getChat(U, id))).messages[0].brief!.questions.map(q => q.must), [true, undefined])
  for (const a of [null, {}, { choices: { song: 1 } }, { choices: { main: 9 } }]) await assert.rejects(chat.answerBrief(U, id, a), { status: 400, message: 'Tap your answer first: Who should I focus on?' })
  assert.equal((await jobs(id)).length, 1)
  await chat.answerBrief(U, id, { choices: { main: 1 } }); await chat.answerBrief(U, id, {})
  assert.equal((await jobs(id)).length, 2)
})
test('several people are tapped: the list goes to the worker, one stays a number, and nothing that was not shown gets through', opts, async () => {
  const face = (n: number) => ({ say: `The person in ${['red', 'green', 'white'][n]}`, does: '', person: `p${n}`, set: { main: `p${n}` } }), none = { say: 'No particular focus', does: '', set: { main: null } }
  const ask = async (more = {}) => {
    const { id } = await on(() => chat.startChat(U, [V], '')); await ready(id)
    await sql`UPDATE pro_edit_briefs SET brief = ${sql.json({ ...BRIEF, questions: [{ id: 'main', ask: 'Who should I focus on?', why: '', guess: 3, choices: [face(0), face(1), face(2), none], ...more }] } as never)} WHERE edit_id = ${id}`
    return id
  }
  const kept = async (id: string) => (await sql`SELECT answers FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].answers.choices
  const said = async (id: string) => (await on(() => chat.getChat(U, id))).messages[0].answered
  for (const [sent, stored, says] of [
    [[2, 0], [0, 2], ['The person in red and The person in white']], [[0, 1, 2], [0, 1, 2], ['The person in red, The person in green and The person in white']],
    [[1], 1, ['The person in green']], [1, 1, ['The person in green']], [[3], 3, ['No particular focus']], [3, 3, ['No particular focus']],
    [[1, 3], 1, ['The person in green']], [[1, 1, 9, 'x'], 1, ['The person in green']],
  ] as const) {
    const id = await ask({ must: true })
    await chat.answerBrief(U, id, { choices: { main: sent } })
    assert.deepEqual([await kept(id), await said(id)], [{ main: stored }, says], JSON.stringify(sent))
  }
  for (const sent of [[], [9], ['0'], '0']) await assert.rejects(chat.answerBrief(U, await ask({ must: true }), { choices: { main: sent } }), { status: 400 })
  // (no other question takes several)
  const id = await ask(); await sql`UPDATE pro_edit_briefs SET brief = ${sql.json(BRIEF as never)} WHERE edit_id = ${id}`
  await chat.answerBrief(U, id, { choices: { song: [0, 1] } }); assert.deepEqual(await kept(id), {})
  // (a plan made again: what was tapped before is shown, and stands without a new tap)
  const again = await ask({ must: true, picked: ['p0', 'p2'] })
  assert.deepEqual((await on(() => chat.getChat(U, again))).messages[0].brief!.questions[0].picked, ['p0', 'p2'])
  await chat.answerBrief(U, again, {}); assert.deepEqual([await kept(again), await said(again)], [{}, ['The person in red and The person in white']])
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

// ── PLAN_MORE ──
const longOn = async <T>(work: () => Promise<T>) => { process.env.PLAN_MORE = 'on'; try { return await on(work) } finally { delete process.env.PLAN_MORE } }
const SCRIPT = `Make it calm 😀\n\nSCRIPT:\n- నమస్తే, మా షాప్ కి రండి\n- ${'a line of it '.repeat(400)}`.trim()
const CANNOT = [{ words: 'star wipe', why: 'We cannot make it yet.', instead: 'I will use the transition “Zoom in” instead.' }]
const MORE = { cannot: CANNOT, settled: { secret: 1 }, other: { 'song:1': { cannot: [], list: false, settled: null } }, list: { parts: ['part1', 'part2', 'part3'].map((id, i) => ({ id, lines: [{ clip: V, start_ms: 0, end_ms: 3000, text: `Line ${i}.` }], show: i ? 'broll' : 'speaker', what: i ? 'a shop' : '', seconds: 3, shot: 'c1s1' })), out: [{ line: { text: 'cut it' }, why: 'not for the video' }] } }
test('PLAN_MORE off: a long message is kept as today, 800 letters on one line, and a brief that has more is shown without it', opts, async () => {
  await table()
  const { id } = await on(() => chat.startChat(U, [V], SCRIPT)), [r] = await sql`SELECT prompt FROM pro_edit_jobs WHERE id = ${id}`
  assert.equal(r.prompt, SCRIPT.replace(/\s+/g, ' ').trim().slice(0, 800)); await ready(id); await sql`UPDATE pro_edit_briefs SET brief = ${sql.json({ ...BRIEF, more: MORE } as never)} WHERE edit_id = ${id}`
  const m = (await on(() => chat.getChat(U, id))).messages[0]; assert.ok(!('more' in m.brief!)); assert.deepEqual(chat.cleanAnswers({ ...BRIEF, more: MORE } as never, { parts: ['part2'] }), { choices: {}, fixes: [], names: {} })
})
test('PLAN_MORE: a script goes to the worker whole; one too long is refused and nothing is made', opts, async () => {
  const { id } = await longOn(() => chat.startChat(U, [V], SCRIPT.replace(/\n/g, '\r\n'))), [job] = await jobs(id)
  assert.ok(SCRIPT.length > 4000); assert.equal(job.style, SCRIPT); assert.equal((await sql`SELECT prompt FROM pro_edit_jobs WHERE id = ${id}`)[0].prompt, SCRIPT); assert.equal((await longOn(() => chat.getChat(U, id))).messages[0].prompt, SCRIPT)
  const n = async () => Number((await sql`SELECT count(*) FROM pro_edit_jobs`)[0].count), was = await n()
  await assert.rejects(longOn(() => chat.startChat(U, [V], 'x'.repeat(6001))), { status: 400, message: /6,001 characters long/ }); assert.equal(await n(), was)
  const { id: six } = await longOn(() => chat.startChat(U, [V], 'త'.repeat(6000))); assert.equal(String((await jobs(six))[0].style).length, 6000)
  await sql`UPDATE pro_edit_jobs SET status = 'done', result = ${sql.json({ final_key: 'x' })} WHERE id = ${six}`
  await assert.rejects(longOn(() => chat.sendChange(U, six, 'x'.repeat(6001))), { status: 400 })
})
test('PLAN_MORE: shown with its pictures, the same after a reload; Go sends that it was shown and what they kept, once', opts, async () => {
  const { id } = await longOn(() => chat.startChat(U, [V], 'star wipe')), get = async () => (await longOn(() => chat.getChat(U, id))).messages[0].brief!
  await ready(id); assert.ok(!('more' in await get()), 'an older brief: today\'s card')
  await sql`UPDATE pro_edit_briefs SET brief = ${sql.json({ ...BRIEF, more: MORE } as never)} WHERE edit_id = ${id}`
  const b = await get(), again = await get()
  assert.deepEqual(b.more!.cannot, CANNOT); assert.deepEqual(b.more!.parts.map(p => [p.id, p.says, p.show, p.seconds]), [['part1', 'Line 0.', 'speaker', 3], ['part2', 'Line 1.', 'broll', 3], ['part3', 'Line 2.', 'broll', 3]]); assert.match(b.more!.parts[0].url!, /c1s1\.jpg/); assert.deepEqual(b.more!.other, { 'song:1': { cannot: [], list: false } }); assert.doesNotMatch(JSON.stringify(b), /secret/); assert.equal(again.more!.parts.length, 3)
  await longOn(() => chat.answerBrief(U, id, { parts: ['part3', 'nope', 'part1', 'part1', 7] })); await longOn(() => chat.answerBrief(U, id, { parts: ['part2'] }))
  const [row] = await sql`SELECT answers FROM pro_edit_briefs WHERE edit_id = ${id}`; assert.deepEqual(row.answers, { choices: {}, fixes: [], names: {}, more: true, parts: ['part3', 'part1'] }); assert.equal((await jobs(id)).length, 2)
  process.env.PLAN_MORE = 'on'; try { await on(async () => { for (const parts of [undefined, 'x', [], ['nope'], ['part1', 'part2', 'part3']]) assert.deepEqual(chat.cleanAnswers({ ...BRIEF, more: MORE } as never, { parts }), { choices: {}, fixes: [], names: {}, more: true }) }) } finally { delete process.env.PLAN_MORE }
})

test('two shots almost the same: both pictures go out signed, the answer comes back, and a card without them has nothing to choose by', opts, async () => {
  await table()
  try {
    const { canShow } = await import('../../app/pro-edit/twoPictures'), { id } = await on(() => chat.startChat(U, [V], '')), pic = (n: number) => ({ id: `c${n}s1_same`, clip: V, ms: 500, shape: 0.5625 })
    const q = { id: 'same', ask: 'These two look almost the same. Which one should I use?', why: '', guess: 2, choices: [{ say: 'The first shot', does: '“a”, at 0:02', set: { same: {} }, photo: pic(1) }, { say: 'The second shot', does: '“b”, at 0:02', set: { same: {} }, photo: pic(2) }, { say: 'You choose', does: '', set: { same: null } }] }
    await ready(id)
    await sql`UPDATE pro_edit_briefs SET brief = ${sql.json({ ...BRIEF, questions: [q] } as never)}, media = '{"c1s1_same": "pro_edits/x/brief/c1s1_same.jpg", "c2s1_same": "pro_edits/x/brief/c2s1_same.jpg"}' WHERE edit_id = ${id}`
    const shown = async () => (await on(() => chat.getChat(U, id))).messages[0].brief!.questions[0], x = await shown()
    assert.deepEqual([x.choices.map(c => /c\ds1_same\.jpg/.exec(c.url ?? '')?.[0]), x.choices[0].photo, canShow(x)], [['c1s1_same.jpg', 'c2s1_same.jpg', undefined], { shape: 0.5625 }, true])
    await sql`UPDATE pro_edit_briefs SET media = '{"c1s1_same": "pro_edits/x/brief/c1s1_same.jpg"}' WHERE edit_id = ${id}`
    assert.equal(canShow(await shown()), false)
    await chat.answerBrief(U, id, { choices: { same: 1 } })
    assert.deepEqual((await sql`SELECT answers FROM pro_edit_briefs WHERE edit_id = ${id}`)[0].answers.choices, { same: 1 })
  } finally { await sql`DROP TABLE pro_edit_briefs` }
})
