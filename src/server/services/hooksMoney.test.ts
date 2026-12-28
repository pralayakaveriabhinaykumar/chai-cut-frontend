import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// What a hook costs and when it is offered, through the service itself against a local throwaway Postgres (it empties the database, so it
// runs on one named hook_test on this PC only):
//   DATABASE_URL=postgres://postgres:t@127.0.0.1:55471/hook_test DB_SSL=off npx tsx --test src/server/services/hooksMoney.test.ts
const LOCAL = /^postgres(ql)?:\/\/[^/]*@(127\.0\.0\.1|localhost)(:\d+)?\/hook_test(\?|$)/.test(process.env.DATABASE_URL ?? '')
const skip = LOCAL ? false : 'needs a local throwaway database named hook_test'
Object.assign(process.env, { HOOKS: 'on', HOOK_BURST: 'on', CREDITS_MODE: 'on', CREDITS_FREE_SIGNUP: '0', R2_ENDPOINT: 'http://127.0.0.1:9', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x', R2_BUCKET_NAME: 'b', R2_BUCKET: 'b' })
type Sql = typeof import('@/lib/db')['default']
let sql: Sql, H: typeof import('./hooks'), C: typeof import('./credits')
const pay = { pay: true }, QUESTION = 'question: few exciting moments (1 good)'

before(async () => {
  if (!LOCAL) return
  sql = (await import('@/lib/db')).default; H = await import('./hooks'); C = await import('./credits')
  await sql.unsafe(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;
    CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text, plan text DEFAULT 'free');
    CREATE TABLE videos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id) ON DELETE CASCADE, source_type text, storage_path text, status text, title text, role text, hook_for_clip uuid, duration_ms int, file_size bigint, created_at timestamptz DEFAULT now());
    CREATE TABLE clips (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid REFERENCES videos(id) ON DELETE CASCADE, start_ms int, end_ms int, title text, trim_ranges jsonb, ai_edit_job_id uuid);
    CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, whole_video boolean, language text, created_at timestamptz DEFAULT now());
    CREATE TABLE transcript_words (transcript_id uuid, word text, word_roman text, start_ms int, end_ms int, speaker_id text);
    CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, error text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE ai_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text, export_included boolean);
    CREATE TABLE ai_usage (id bigserial PRIMARY KEY, user_id uuid, video_id uuid, job_id uuid, purpose text, model text, cost_micro_usd bigint);
    CREATE TABLE clip_hooks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clip_id uuid NOT NULL REFERENCES clips(id) ON DELETE CASCADE, user_id uuid, kind text, status text NOT NULL DEFAULT 'queued', progress int NOT NULL DEFAULT 0,
      user_message text, error text, mood text, style text, plan jsonb, choices jsonb, choice_index int DEFAULT 0, events jsonb, hook_video_id uuid, transition jsonb, parent_id uuid, hold_id uuid, job_id uuid, looks jsonb, title jsonb,
      created_at timestamptz DEFAULT clock_timestamp(), updated_at timestamptz DEFAULT now());
    CREATE UNIQUE INDEX clip_hooks_one_making ON clip_hooks (clip_id) WHERE status IN ('queued','running');`)
  await C.ensureCreditsSchema()
})
after(async () => { if (LOCAL) await sql.end({ timeout: 2 }) })

async function user() {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users DEFAULT VALUES RETURNING id`
  await C.grant(u.id, { kind: 'plan', amount: 20, expiresAt: new Date(Date.now() + 9e8), sourceRef: `x:${u.id}` })
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, storage_path) VALUES (${u.id}, 'v.mp4') RETURNING id`
  const [c] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, start_ms, end_ms) VALUES (${v.id}, 0, 60000) RETURNING id`
  const [t] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id, whole_video, language) VALUES (${v.id}, true, 'en') RETURNING id`
  await sql`INSERT INTO transcript_words VALUES (${t.id}, 'hello', null, 1000, 1500, 'S1')`
  return { u: u.id, c: c.id }
}
const burst = { mood: 'story', plan: { pieces: [[4, 5.5], [12, 13.5]], length: 3, burst: { type: 'burst', hand_over: 0.35 } } }
/** What the worker writes when the hook being made is finished */
async function worker(clip: string, status: string, error: string | null = null, plan: unknown = burst, choices: unknown[] = []) {
  const [h] = await sql<{ id: string; job_id: string }[]>`SELECT id, job_id FROM clip_hooks WHERE clip_id = ${clip} AND status = 'queued'`
  assert.ok(h, 'nothing is being made')
  const [v] = status === 'ready' ? await sql<{ id: string }[]>`INSERT INTO videos (storage_path, role, hook_for_clip) VALUES ('h.mp4', 'asset', ${clip}) RETURNING id` : [{ id: null }]
  await sql`UPDATE clip_hooks SET status = ${status}, error = ${error}, hook_video_id = ${v.id}, plan = ${status === 'ready' ? sql.json(plan as never) : sql`plan`}, choices = ${sql.json(choices as never)}, mood = 'story' WHERE id = ${h.id}`
  await sql`UPDATE jobs SET status = 'done' WHERE id = ${h.job_id}`
}
const credits = async (u: string) => { await C.sweep(u); return (await C.balance(u)).balance }
const rows = async (c: string) => (await sql`SELECT 1 FROM clip_hooks WHERE clip_id = ${c}`).length

test('the question costs nothing; its yes makes one hook; an old tab pressing yes again gets that hook and pays nothing', { skip }, async () => {
  const { u, c } = await user()
  await H.makeHook(u, c, pay); await worker(c, 'none', QUESTION)
  assert.equal(await credits(u), 20)
  await Promise.all([1, 2, 3].map(() => H.makeHook(u, c, { pay: true, anyway: true })))
  const [row] = await sql<{ plan: { anyway?: boolean } }[]>`SELECT plan FROM clip_hooks WHERE clip_id = ${c} AND status = 'queued'`
  assert.equal(row.plan.anyway, true)
  await worker(c, 'ready'); assert.equal(await credits(u), 17)
  const st = await H.makeHook(u, c, { pay: true, anyway: true })
  assert.deepEqual([st.hooks[0].status, await rows(c), await credits(u)], ['ready', 2, 17])
})

test('when nothing at all can be made it is said once, free, and not started again until the clip changes', { skip }, async () => {
  const { u, c } = await user()
  await H.makeHook(u, c, pay); await worker(c, 'none', QUESTION)
  await H.makeHook(u, c, { pay: true, anyway: true }); await worker(c, 'none', 'nothing: no type of hook could be made')
  for (const body of [pay, { pay: true, anyway: true }]) assert.equal((await H.makeHook(u, c, body)).hooks[0].asks, false)
  assert.deepEqual([await rows(c), await credits(u)], [2, 20])
  await sql`UPDATE clips SET trim_ranges = '[[0,2000]]' WHERE id = ${c}`
  await H.makeHook(u, c, pay); assert.equal(await rows(c), 3)
})

test('"Start the clip there" is offered until it is done, however often it is looked at', { skip }, async () => {
  const { u, c } = await user(), at = (cut: number) => ({ mood: 'story', plan: { pieces: [], length: 0, burst: { type: 'start_later', cut_ms: cut, at_ms: 4200, first_words: 'a b' } } })
  await H.makeHook(u, c, pay); await worker(c, 'ready', null, at(4200))
  const now = async () => (await H.getHooks(u, c)).hooks[0].start_later
  assert.deepEqual(await now(), { cut_ms: 4200, first_words: 'a b', done: false })
  await sql`UPDATE clips SET trim_ranges = '[[1000,2000]]' WHERE id = ${c}`; assert.equal((await now())!.cut_ms, 3200)
  for (const [start, trims] of [[0, '[[0,4200]]'], [4200, null]] as const) {
    await sql`UPDATE clips SET start_ms = ${start}, trim_ranges = ${trims}::text::jsonb WHERE id = ${c}`
    assert.deepEqual([(await now())!.cut_ms, (await now())!.done], [0, true])
  }
})

test('a clip that should only start later can still be given a hook: "anyway" answers that suggestion too', { skip }, async () => {
  const { u, c } = await user(), later = { mood: 'story', plan: { pieces: [], length: 0, burst: { type: 'start_later', cut_ms: 4200, at_ms: 4200, first_words: 'a b' } } }
  await H.makeHook(u, c, pay); await worker(c, 'ready', null, later)
  await sql`UPDATE clip_hooks SET hook_video_id = NULL, style = 'start_later' WHERE clip_id = ${c}`; assert.equal(await credits(u), 20)   // (only advice, no hook was made: nothing is taken)
  await H.makeHook(u, c, { pay: true, anyway: true })
  const [row] = await sql<{ plan: { anyway?: boolean } }[]>`SELECT plan FROM clip_hooks WHERE clip_id = ${c} AND status = 'queued'`
  assert.equal(row?.plan.anyway, true)
})

test('Try another and Change style: a credit each, nothing when there is nothing left or the clip has it already', { skip }, async () => {
  const { u, c } = await user(), other = { ...burst, mood: 'funny', plan: { ...burst.plan, pieces: [[20, 21.5], [30, 31.5]] } }
  await assert.rejects(H.anotherHook(u, c, pay), /Make a hook first/)
  await H.makeHook(u, c, pay); await worker(c, 'ready', null, burst, [other])
  await assert.rejects(H.anotherHook(u, c, {}), (e: { status?: number; credits?: number }) => e.status === 402 && e.credits === 1)
  await H.anotherHook(u, c, pay); await worker(c, 'ready', null, other, [other]); assert.equal(await credits(u), 16)
  await assert.rejects(H.anotherHook(u, c, pay), /no other strong moments/)
  await H.restyleHook(u, c, { pay: true, look: 'pop' } as never)
  const [row] = await sql<{ plan: { plan: { burst: { look?: string } } } }[]>`SELECT plan FROM clip_hooks WHERE clip_id = ${c} AND status = 'queued'`
  assert.equal(row.plan.plan.burst.look, 'pop'); await worker(c, 'ready', null, row.plan, [other]); assert.equal(await credits(u), 15)
  await assert.rejects(H.restyleHook(u, c, { pay: true, look: 'pop' } as never), /already/); assert.equal(await credits(u), 15)
})
