import { test, before, after, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { aboutIt, makeTables } from './forgetTables'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'

// Rows about a person, a video or a clip in tables with no foreign key (forget.ts). It sweeps, fills and takes away tables: on a local database
// with the site's tables and nobody in it only (scripts/ci makes one for each test file), never one somebody works with
let unfit: string | false = false
async function look(): Promise<string | false> {
  const url = process.env.DATABASE_URL ?? ''
  if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) return 'needs a local DATABASE_URL'
  const db = (await import('postgres')).default(url, { ssl: false, max: 1 })
  try { return (await db`SELECT 1 FROM users LIMIT 1`).length ? 'needs a throwaway database: this one has accounts in it' : false } catch { return 'needs a database with the site’s tables' } finally { await db.end() }
}
const check = (name: string, run: (t: TestContext) => Promise<void>) => test(name, async t => { if (unfit) t.skip(unfit); else await run(t) })
let sql: typeof import('@/lib/db').default, r2: FakeR2, forget: typeof import('./forget'), purgeAccount: typeof import('./account').purgeAccount
before(async () => {
  if (unfit = await look()) return
  r2 = await startFakeR2(); useLocalTestSettings(r2); sql = (await import('@/lib/db')).default; forget = await import('./forget'); ({ purgeAccount } = await import('./account'))
  await makeTables(sql)
})
after(async () => { if (unfit) return; await sql.end({ timeout: 5 }); await r2.close() })

const TABLES = ['client_errors', 'copy_pieces', 'device_results', 'device_shadow', 'job_events', 'subedit_shadow', 'job_costs', 'ai_usage', 'admin_storage_users', 'waitlist', 'admin_log']
async function person(days = 0) {
  const email = `forget-${randomUUID()}@example.test`
  const [u] = await sql`INSERT INTO users (email, plan) VALUES (${email}, 'free') RETURNING id`
  const [v] = await sql`INSERT INTO videos (user_id, source_type, status, storage_path) VALUES (${u.id}, 'upload', 'ready', ${`raw/${u.id}/v.mp4`}) RETURNING id`
  const [c] = await sql`INSERT INTO clips (video_id, start_ms, end_ms) VALUES (${v.id}, 0, 1000) RETURNING id`
  const a = { u: u.id as string, v: v.id as string, c: c.id as string, email }
  return { ...a, piece: `raw/${a.u}/v_copy/720_0_60000.mp4`, ...await aboutIt(sql, a, days) }
}
type Person = Awaited<ReturnType<typeof person>>
/** Tables with a row that names any of these */
async function naming(...ids: string[]): Promise<string[]> {
  const found: string[] = []
  for (const t of TABLES) if ((await sql`SELECT 1 FROM ${sql(t)} x WHERE x::text ~* ${ids.join('|')} LIMIT 1`).length) found.push(t)
  return found.sort()
}
const all = (p: Person) => naming(p.u, p.v, p.c, p.email), whole = [...TABLES].sort()

check('an account deleted: no row names it, its video or its clip; what it cost stays, added up as before; an admin’s deed stays without whom; others keep theirs', async () => {
  const a = await person(), b = await person()
  assert.deepEqual(await all(a), whole)
  await purgeAccount(a.u)
  assert.deepEqual(await all(a), []); assert.deepEqual(await all(b), whole)
  const [cost] = await sql`SELECT inr, feature, user_id, video_id FROM job_costs WHERE job_id = ${a.job}`
  assert.deepEqual({ ...cost }, { inr: 2.5, feature: 'captions', user_id: null, video_id: null })
  assert.equal((await sql`SELECT 1 FROM ai_usage WHERE job_id = ${a.job} AND user_id IS NULL AND video_id IS NULL`).length, 1)
  const log = await sql`SELECT action, admin_email, target, reason, detail FROM admin_log WHERE target_user_id IS NULL`
  assert.deepEqual(log.map(r => ({ ...r })), [{ action: 'gave_credits', admin_email: 'admin@example.test', target: null, reason: null, detail: {} }])
  // (again: nothing more happens)
  await purgeAccount(a.u); assert.deepEqual(await all(b), whole)
  await purgeAccount(b.u)
})

check('a video and a clip deleted before the account: rows about them go as well, also jobs that name the person only in a path', async () => {
  const { deleteVideos } = await import('./videos'), a = await person(), keep = await person()
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: a.v, storage_path: `raw/${a.u}/v.mp4` })}, 'done'), ('proxy', ${sql.json({ video_id: a.v })}, 'done'), ('make_hook', ${sql.json({ signals_clip_id: a.c })}, 'done')`
  const other = await sql`INSERT INTO jobs (type, payload, status) VALUES ('proxy', ${sql.json({ video_id: keep.v })}, 'done') RETURNING id`
  // (someone else's job with a logo the account shared with them)
  const shared = await sql`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${sql.json({ user_id: keep.u, logo: `brand/${a.u}/logo.png` })}, 'processing') RETURNING id`
  r2.put(a.piece)
  await deleteVideos(a.u, [a.v])
  assert.equal(r2.files.has(a.piece), false, 'the piece of the editing copy is a file of the video')
  const left = await naming(a.v)
  for (const t of ['copy_pieces', 'device_results', 'device_shadow', 'job_events']) assert.ok(!left.includes(t), t)
  assert.ok(!(await naming(a.c)).includes('subedit_shadow'))
  // (the account is there: its costs and crashes are still its own)
  assert.ok((await naming(a.u)).includes('job_costs'))
  await sql`INSERT INTO device_shadow (video_id, task) VALUES (${a.v}, 'late')`
  await purgeAccount(a.u)
  assert.deepEqual(await all(a), [])
  assert.equal((await sql`SELECT 1 FROM jobs WHERE payload::text ~ ${[a.u, a.v, a.c].join('|')} AND id <> ${shared[0].id}`).length, 0)
  assert.equal((await sql`SELECT 1 FROM jobs WHERE id IN (${other[0].id}, ${shared[0].id})`).length, 2)
  await purgeAccount(keep.u)
})

check('one clip deleted: the two readings of it go, the video’s rows stay; an uploaded B-roll’s go with it', async () => {
  const { deleteClips } = await import('./clips'), { deleteUploads } = await import('./videos'), a = await person()
  await deleteClips(a.u, [a.c])
  assert.ok(!(await all(a)).includes('subedit_shadow')); assert.ok((await naming(a.v)).includes('device_results'))
  await sql`UPDATE videos SET role = 'asset' WHERE id = ${a.v}`; await deleteUploads([{ id: a.v, storage_path: `raw/${a.u}/v.mp4` }])
  assert.ok(!(await naming(a.v)).includes('device_results'))
  await purgeAccount(a.u)
})

check('two videos made from one file: a piece both have keeps its file until the second goes', async () => {
  const { deleteVideos } = await import('./videos'), a = await person()
  const [w] = await sql`INSERT INTO videos (user_id, source_type, status, storage_path) VALUES (${a.u}, 'upload', 'ready', ${`raw/${a.u}/v.mp4`}) RETURNING id`
  await sql`INSERT INTO copy_pieces (video_id, start_ms, end_ms, height, r2_key, status) VALUES (${w.id}, 0, 60000, 720, ${a.piece}, 'ready')`
  r2.put(a.piece)
  await deleteVideos(a.u, [a.v]); assert.ok(r2.files.has(a.piece))
  await deleteVideos(a.u, [w.id]); assert.ok(!r2.files.has(a.piece))
  await purgeAccount(a.u)
})

check('by email: the waiting list, an invitation from someone else, sign-in links; not an address that only looks like it', async () => {
  const a = await person(), b = await person(), near = `x${a.email}`
  await sql`INSERT INTO waitlist (email) VALUES (${near})`
  const [kit] = await sql`INSERT INTO brand_kits (user_id, name) VALUES (${b.u}, 'k') RETURNING id`
  for (const e of [a.email, near]) await sql`INSERT INTO brand_kit_invites (kit_id, email, role, invited_by) VALUES (${kit.id}, ${e}, 'viewer', ${b.u})`
  await sql`INSERT INTO verification_tokens (identifier, token, expires) VALUES (${a.email}, ${randomUUID()}, now())`
  await purgeAccount(a.u)
  assert.deepEqual((await sql`SELECT email FROM waitlist WHERE strpos(lower(email), ${a.email}) > 0`).map(r => r.email), [near])
  assert.deepEqual((await sql`SELECT email FROM brand_kit_invites WHERE kit_id = ${kit.id}`).map(r => r.email), [near])
  assert.equal((await sql`SELECT 1 FROM verification_tokens WHERE identifier = ${a.email}`).length, 0)
  await purgeAccount(b.u); await sql`DELETE FROM waitlist WHERE email = ${near}`
})

check('words of a prompt we could not make: gone with the only one who asked; asked for by others too, only this one’s ask goes', async () => {
  const a = await person(), other = `prompt:${randomUUID()}`
  const [e] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id) VALUES (${a.v}, ${a.u}) RETURNING id`, mine = `prompt:${e.id}`, gone = randomUUID()
  // (an edit of a video deleted before: only its job still knows it)
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${sql.json({ pro_edit_job_id: gone, user_id: a.u })}, 'done')`
  const gap = (key: string, sources: string[]) => sql`INSERT INTO style_gaps (key, name, sources) VALUES (${key}, ${key}, ${sql.json(sources)})`
  await gap('my shop melts', [mine]); await gap('my dog flies', [`prompt:${gone}`, mine]); await gap('fire', [mine, other]); await gap('snow', [other]); await gap('none yet', [])
  await purgeAccount(a.u)
  assert.deepEqual((await sql`SELECT key, sources FROM style_gaps ORDER BY key`).map(r => [r.key, r.sources]), [['fire', [other]], ['none yet', []], ['snow', [other]]])
})

check('the sweep: what a worker wrote after the deletion, and what was left before this was here, goes after a day; the living keep all', async () => {
  const ghost = { u: randomUUID(), v: randomUUID(), c: randomUUID(), email: 'ghost@example.test' }, fresh = { u: randomUUID(), v: randomUUID(), c: randomUUID(), email: 'fresh@example.test' }
  const live = await person(40), old = await person(40)
  const { job } = await aboutIt(sql, { ...ghost, u: old.u }, 3); await sql`UPDATE job_costs SET user_id = ${ghost.u} WHERE job_id = ${job}`; await sql`UPDATE client_errors SET user_id = ${ghost.u} WHERE clip_id = ${ghost.c} AND user_id IS NOT NULL`
  await sql`UPDATE ai_usage SET user_id = NULL WHERE job_id = ${job}`; await sql`INSERT INTO admin_storage_users VALUES (${ghost.u}, 1, 1, 1, 0, 0, 0)`
  const piece = `raw/${old.u}/v_copy/720_0_60000.mp4`, lone = `raw/${ghost.u}/v_copy/720_0_60000.mp4`
  await sql`UPDATE copy_pieces SET r2_key = ${lone} WHERE video_id = ${ghost.v}`; r2.put(piece, 'x'); r2.put(lone, 'x')
  await sql`INSERT INTO device_results (video_id, task, version, data) VALUES (${fresh.v}, 'framing', 1, '{}')`
  // (an account the admin deleted, which can still be restored)
  await (await import('./accountDeletion')).ensureDeletionSchema(); await sql`UPDATE users SET deleted_at = now(), purge_at = now() + interval '20 days' WHERE id = ${old.u}`
  const n = await forget.sweepForgotten({ batch: 1 })
  assert.deepEqual(await naming(ghost.u, ghost.v, ghost.c), [])
  assert.equal((await sql`SELECT 1 FROM job_costs WHERE job_id = ${job} AND inr = 2.5`).length, 1, 'the cost stays')
  assert.deepEqual([await all(live), await all(old)], [whole, whole]); assert.deepEqual(await naming(fresh.v), ['device_results'], 'not a day old')
  assert.equal(n.copy_pieces, 1); assert.equal(n.client_errors, 2); assert.equal(n.job_events, 2)
  await (await import('./fileDeletions')).deleteNoted(); assert.deepEqual([r2.files.has(piece), r2.files.has(lone)], [true, false])
  assert.deepEqual(await forget.sweepForgotten(), {}, 'a second round finds nothing')
  await purgeAccount(live.u); await purgeAccount(old.u); await sql`DELETE FROM device_results WHERE video_id = ${fresh.v}`; await sql`DELETE FROM waitlist`
})

// (with 1,000,000 + 300,000 + 300,000 rows it took 1.9 s on a laptop, 2 Jan 2027)
check('very many rows about others: an account still goes in a few seconds', async t => {
  const a = await person()
  await sql.unsafe(`INSERT INTO job_events (video_id, job_id, step, status, meta) SELECT gen_random_uuid(), gen_random_uuid(), 'render', 'end', '{"ms": 1}' FROM generate_series(1, 200000);
    INSERT INTO job_costs (job_id, video_id, user_id, feature, inr) SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'captions', 1 FROM generate_series(1, 100000);
    INSERT INTO jobs (type, payload, status) SELECT 'proxy', jsonb_build_object('video_id', gen_random_uuid(), 'storage_path', 'raw/' || gen_random_uuid() || '/v.mp4'), 'done' FROM generate_series(1, 100000); ANALYZE job_events; ANALYZE jobs`)
  // (someone who made many videos)
  await sql`INSERT INTO account_records (user_id, what, ids) SELECT ${a.u}, 'videos_deleted', array_agg(gen_random_uuid()::text) FROM generate_series(1, 2000)`
  const t0 = Date.now(); await purgeAccount(a.u); const ms = Date.now() - t0
  t.diagnostic(`account deleted in ${ms} ms`)
  assert.deepEqual(await all(a), []); assert.ok(ms < 15_000, `${ms} ms`)
  await sql.unsafe('TRUNCATE job_events, job_costs, jobs CASCADE')
})

check('a server where these tables, or a column of them, are not there yet: accounts, videos and clips are deleted, and the sweep goes round', async () => {
  const { deleteVideos } = await import('./videos'), a = await person(), b = await person()
  await sql.unsafe(`ALTER TABLE client_errors DROP COLUMN clip_id; ALTER TABLE job_events DROP COLUMN meta; ALTER TABLE job_costs DROP COLUMN video_id;
    DROP TABLE copy_pieces, device_results, device_shadow, subedit_shadow, waitlist, admin_storage_users, admin_log, style_gaps, verification_tokens, brand_kit_invites`)
  await deleteVideos(a.u, [a.v]); await purgeAccount(a.u); assert.deepEqual(await forget.sweepForgotten(), {})
  await sql.unsafe('DROP TABLE client_errors, job_events, job_costs')
  await purgeAccount(b.u); assert.deepEqual(await forget.sweepForgotten(), {})
  assert.equal((await sql`SELECT 1 FROM users WHERE id IN (${a.u}, ${b.u})`).length, 0)
})

test('the sweep runs only where it was switched on', async () => {
  const { forgetSweepOn } = await import('./forget'), was = { f: process.env.FORGET_SWEEP, s: process.env.FILE_SWEEP }
  try {
    process.env.FILE_SWEEP = 'on'; delete process.env.FORGET_SWEEP; assert.equal(forgetSweepOn(), false)
    process.env.FORGET_SWEEP = 'on'; assert.equal(forgetSweepOn(), true)
    process.env.FILE_SWEEP = 'off'; assert.equal(forgetSweepOn(), false)
  } finally { for (const [k, v] of [['FORGET_SWEEP', was.f], ['FILE_SWEEP', was.s]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v }
})
