import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'
import { folderOnly, folderWith, UPLOADS_FOLDER } from '@/lib/proFolders'

// A Pro edit is one folder on the dashboard. The site's tables on a local Postgres, storage pretended:
//   DB_SSL=off DATABASE_URL=postgresql://postgres:local@127.0.0.1:5433/shortcut_local npx tsx --test src/server/services/proEditFolders.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')
const opts = { skip: LOCAL ? false : 'needs a local DATABASE_URL' }
let sql: typeof import('@/lib/db').default, r2: FakeR2, svc: typeof import('./proEditFolders')
const users: string[] = []
before(async () => {
  if (!LOCAL) return
  r2 = await startFakeR2(); useLocalTestSettings(r2); Object.assign(process.env, { PRO_EDIT: 'on', PRO_FOLDERS: 'on', PRO_EDIT_USERS: 'all' })
  sql = (await import('@/lib/db')).default; svc = await import('./proEditFolders')
  await (await import('./storage')).ensureStorageSchema()
  await sql`CREATE TABLE IF NOT EXISTS pro_edit_briefs (edit_id uuid PRIMARY KEY REFERENCES pro_edit_jobs(id) ON DELETE CASCADE, user_id uuid NOT NULL, status text NOT NULL DEFAULT 'reading', start jsonb NOT NULL, graph_id uuid, brief jsonb, media jsonb, answers jsonb, answered_at timestamptz, created_at timestamptz NOT NULL DEFAULT now())`
  // (the worker makes the table with this; a copy of the tables' layout alone has no keys)
  const [key] = await sql`SELECT 1 FROM pg_constraint WHERE conrelid = 'pro_edit_jobs'::regclass AND contype = 'f' AND confrelid = 'videos'::regclass`
  if (!key) await sql`ALTER TABLE pro_edit_jobs ADD FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE NOT VALID`
})
after(async () => { if (LOCAL) { await sql`DELETE FROM jobs WHERE payload->>'folder_test' = 'yes'`; await sql`DELETE FROM pro_edit_jobs WHERE user_id = ANY(${users})`; await sql`DELETE FROM users WHERE id = ANY(${users})`; await sql.end({ timeout: 5 }); await r2.close() } })

const user = async () => { const [u] = await sql`INSERT INTO users (email, plan) VALUES (${`folders-${randomUUID()}@example.test`}, 'starter') RETURNING id`; users.push(u.id); return u.id as string }
/** up: uploaded in Pro edit (true), elsewhere (false), from before it was written down (null) */
const video = async (u: string, up: boolean | null, title = 'x') => (await sql`INSERT INTO videos (user_id, source_type, title, status, storage_path, pro_edit_upload) VALUES (${u}, 'upload', ${title}, 'ready', ${`raw/${randomUUID()}.mp4`}, ${up}) RETURNING id`)[0].id as string
const edit = async (u: string, ids: string[], o: { parent?: string; prompt?: string; status?: string; list?: boolean; result?: object } = {}) =>
  (await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status, prompt, parent_id, result, created_at) VALUES (${ids[0]}, ${u}, ${o.list === false ? null : sql.json(ids)}, ${o.status ?? 'done'}, ${o.prompt ?? null}, ${o.parent ?? null}, ${o.result ? sql.json(o.result as never) : null}, clock_timestamp()) RETURNING id`)[0].id as string
const look = async (u: string) => { const { listVideos } = await import('./videos'), rows = await listVideos(u), r = await svc.foldersOf(u, rows as never); return { ...r, loose: rows.map(v => v.id as string).filter(v => !r.only.has(v)) } }
const status = (n: number) => (e: { status?: number }) => e.status === n

test('which videos are only in their folder', () => {
  const is = (uploadedInProEdit: boolean | null, clipCount: number, inEdit: boolean) => folderOnly({ uploadedInProEdit, clipCount }, inEdit)
  assert.deepEqual([is(true, 0, true), is(true, 3, true), is(true, 0, false)], [true, true, true], 'uploaded in Pro edit')
  assert.deepEqual([is(false, 0, true), is(false, 0, false)], [false, false], 'uploaded on the dashboard')
  assert.deepEqual([is(null, 0, true), is(null, 1, true), is(null, 0, false)], [true, false, false], 'from before')
})

test('ten clips and one picked from the dashboard: one folder, in the order sent; the picked one is in both places', opts, async () => {
  const u = await user(), mine = await video(u, false), clips: string[] = []
  for (let i = 0; i < 10; i++) clips.push(await video(u, true))
  const id = await edit(u, [...clips, mine], { prompt: 'Goa trip reel\nfast cuts' }), r = await look(u)
  assert.equal(r.folders.length, 1)
  assert.deepEqual({ ...r.folders[0], created_at: '' }, { id, name: 'Goa trip reel', created_at: '', state: 'ready', video_ids: [...clips, mine], starts: [clips[0]] })
  assert.deepEqual(r.loose, [mine]); assert.equal(folderWith(r.folders, clips[3])?.id, id)
})
test('uploaded and never sent: one folder of them; an old one that no edit uses stays on the dashboard', opts, async () => {
  const u = await user(), [a, b, old] = [await video(u, true), await video(u, true), await video(u, null)], r = await look(u)
  assert.deepEqual(r.folders.map(f => [f.id, f.state, [...f.video_ids].sort()]), [[UPLOADS_FOLDER, 'uploads', [a, b].sort()]]); assert.deepEqual(r.loose, [old])
})
test('an old edit is a folder too: a clip that clips were made from stays on the dashboard as well', opts, async () => {
  const u = await user(), [a, b] = [await video(u, null), await video(u, null)]
  await sql`INSERT INTO clips (video_id, title, start_ms, end_ms) VALUES (${b}, 'c', 0, 1000)`
  const id = await edit(u, [a, b], { list: false })
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${sql.json({ folder_test: 'yes', pro_edit_job_id: id, video_ids: [a, b] })}, 'done')`
  const r = await look(u); assert.deepEqual(r.folders[0].video_ids, [a, b], 'its clips read from its job'); assert.deepEqual(r.loose, [b])
})
test('a clip in two edits is in both folders; one added by a later change is in the same folder; a deleted clip is gone from it', opts, async () => {
  const u = await user(), [a, b, c] = [await video(u, true), await video(u, true), await video(u, true)]
  const one = await edit(u, [a, b]), two = await edit(u, [c, b]); await edit(u, [a, b, c], { parent: one })
  const at = (fs: { id: string; video_ids: string[] }[], id: string) => fs.find(f => f.id === id)?.video_ids
  let r = await look(u); assert.deepEqual([r.folders.length, at(r.folders, one), at(r.folders, two)], [2, [a, b, c], [c, b]])
  const { deleteVideos } = await import('./videos')
  await deleteVideos(u, [b]); r = await look(u); assert.deepEqual([at(r.folders, one), at(r.folders, two)], [[a, c], [c]])
  // (the clip an edit began with takes the edit: what the delete question warns of. Its other clips are not lost)
  await deleteVideos(u, [c]); r = await look(u); assert.deepEqual(r.folders.map(f => f.id), [one])
  const d = await video(u, true); await sql`UPDATE pro_edit_jobs SET video_ids = ${sql.json([a, d])} WHERE id = ${one}`
  await deleteVideos(u, [a]); r = await look(u); assert.deepEqual(r.folders.map(f => [f.id, f.video_ids]), [[UPLOADS_FOLDER, [d]]])
})
test('what the card says: working, a plan to answer, ready (also when a later change failed), failed', opts, async () => {
  const u = await user(), v = async () => [await video(u, true)], state = async (id: string) => (await look(u)).folders.find(f => f.id === id)?.state
  const asked = await edit(u, await v(), { status: 'queued' }); assert.equal(await state(asked), 'working')
  await sql`INSERT INTO pro_edit_briefs (edit_id, user_id, start, status) VALUES (${asked}, ${u}, '{}', 'ready')`; assert.equal(await state(asked), 'asking')
  await sql`UPDATE pro_edit_briefs SET status = 'answered' WHERE edit_id = ${asked}`; assert.equal(await state(asked), 'working')
  const failed = await edit(u, await v(), { status: 'failed' }); assert.equal(await state(failed), 'failed')
  const clip = await v(), done = await edit(u, clip); await edit(u, clip, { parent: done, status: 'failed' }); assert.equal(await state(done), 'ready')
  await edit(u, clip, { parent: done, status: 'running' }); assert.equal(await state(done), 'working')
})
test('the folder\'s video is the newest finished one; a name is kept and is the chat\'s too; nobody else\'s', opts, async () => {
  const u = await user(), o = await user(), v = [await video(u, true, 'Beach')], id = await edit(u, v, { result: { final_key: 'pro_edits/a/final.mp4' } })
  assert.equal((await look(u)).folders[0].name, 'Beach')
  await edit(u, v, { parent: id, result: { final_key: 'pro_edits/b/final.mp4', shape: 'wide' } }); await edit(u, v, { parent: id, status: 'failed' })
  const got = await svc.folderVideo(u, id); assert.match(got.video_url!, /pro_edits\/b\/final\.mp4/); assert.equal(got.wide, true)
  const going = await edit(u, v, { status: 'running' }); assert.equal((await svc.folderVideo(u, going)).video_url, null)
  assert.deepEqual(await svc.renameFolder(u, id, '  My   reel '), { name: 'My reel' })
  const { listChats } = await import('./proEditChat')
  assert.equal((await look(u)).folders.find(f => f.id === id)!.name, 'My reel'); assert.equal((await listChats(u)).chats.find(c => c.id === id)!.title, 'My reel')
  await assert.rejects(svc.renameFolder(u, id, ' '), status(400)); await assert.rejects(svc.folderVideo(u, 'uploads'), status(404))
  await assert.rejects(svc.folderVideo(o, id), status(404)); await assert.rejects(svc.renameFolder(o, id, 'x'), status(404)); assert.deepEqual((await look(o)).folders, [])
  // (only who has Pro edit)
  process.env.PRO_EDIT_USERS = 'someone@example.test'; try { assert.equal(await svc.proFoldersFor(u), false); await assert.rejects(svc.folderVideo(u, id), status(404)); await assert.rejects(svc.renameFolder(u, id, 'x'), status(404)) } finally { process.env.PRO_EDIT_USERS = 'all' }
  process.env.PRO_FOLDERS = ''; try { assert.equal(svc.proFoldersOn(), false); await assert.rejects(svc.folderVideo(u, id), status(404)) } finally { process.env.PRO_FOLDERS = 'on' }
})
test('an upload says where it was made: the file, and the sound that comes before it; anything else says no', opts, async () => {
  const { completeUpload } = await import('./ingest'), { realSoundDeps } = await import('./soundFirst'), u = await user()
  await sql`UPDATE users SET plan = 'creator' WHERE id = ${u}`
  const mark = async (id: string) => (await sql`SELECT pro_edit_upload AS m FROM videos WHERE id = ${id}`)[0].m
  const up = async (pro?: boolean, asset = false) => { const key = `raw/${u}/${randomUUID()}.mp4`; r2.put(key); return mark((await completeUpload(u, key, 5000, 'x', asset, pro)).video_id) }
  assert.deepEqual([await up(true), await up(), await up(true, true)], [true, false, false])
  const { db } = await realSoundDeps(), early = (proEdit?: true) => db.createEarly(u, { storagePath: `raw/${u}/${randomUUID()}.mp4`, audioKey: 'k', title: 'x', durationMs: 1000, probe: null, proEdit })
  assert.deepEqual([await mark((await early(true))!), await mark((await early())!)], [true, false])
  const [plain] = await sql`INSERT INTO videos (user_id, source_type, status) VALUES (${u}, 'link', 'uploaded') RETURNING pro_edit_upload AS m`; assert.equal(plain.m, false)
})
