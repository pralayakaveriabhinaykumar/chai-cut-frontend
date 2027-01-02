import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'

// Stored files go with their rows, whatever storage does at that moment, and never while something uses them. The site's tables on a local
// Postgres, storage pretended:
//   DB_SSL=off DATABASE_URL=postgresql://postgres:local@127.0.0.1:5433/shortcut_local npx tsx --test src/server/services/fileDeletions.test.ts
const opts = { skip: /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '') ? false : 'needs a local DATABASE_URL' }
type Cmd = { constructor: { name: string }; input: { Key?: string } }
let sql: typeof import('@/lib/db').default, r2: FakeR2, client: { send: unknown }, send: (c: never, o?: never) => Promise<unknown>, files: typeof import('./fileDeletions')
const users: string[] = []
before(async () => {
  if (opts.skip) return
  r2 = await startFakeR2(); useLocalTestSettings(r2); sql = (await import('@/lib/db')).default; files = await import('./fileDeletions')
  client = (await import('@/lib/r2')).r2; send = (client.send as typeof send).bind(client)
  await sql.unsafe(`ALTER TABLE crop_boxes ADD COLUMN IF NOT EXISTS source_video_id uuid; ALTER TABLE overlays ADD COLUMN IF NOT EXISTS source_video_id uuid; ALTER TABLE segments ADD COLUMN IF NOT EXISTS frame jsonb;
    CREATE TABLE IF NOT EXISTS clip_thumbnails (clip_id uuid PRIMARY KEY REFERENCES clips(id) ON DELETE CASCADE); CREATE TABLE IF NOT EXISTS brand_kits (user_id uuid REFERENCES users(id) ON DELETE CASCADE, name text, data jsonb)`)
  await files.ensureFileDeletions()
})
afterEach(async () => { if (opts.skip) return; up(); await sql`DELETE FROM file_deletions` })
after(async () => { if (opts.skip) return; await sql`DELETE FROM users WHERE id = ANY(${users})`; await sql.end({ timeout: 5 }); await r2.close() })

const down = (what: RegExp = /./) => { client.send = async (c: Cmd) => { if (what.test(c.constructor.name)) throw new Error('storage is down'); return send(c as never) } }, up = () => { client.send = send }
const user = async () => { const [u] = await sql`INSERT INTO users (email, plan) VALUES (${`del-${randomUUID()}@example.test`}, 'starter') RETURNING id`; users.push(u.id); return u.id as string }
const put = (...keys: string[]) => { for (const k of keys) r2.put(k); return () => keys.filter(k => r2.files.has(k)) }
const noted = async () => (await sql`SELECT key FROM file_deletions WHERE due_at <= now() ORDER BY 1`).map(r => r.key as string)
async function video(u: string, key = `raw/${u}/${randomUUID()}.mp4`, role = 'project', stock: string | null = null) {
  const [v] = await sql`INSERT INTO videos (user_id, source_type, title, status, storage_path, role, stock_ref) VALUES (${u}, 'upload', 'x', 'ready', ${key}, ${role}, ${stock}) RETURNING id`
  const base = key.replace(/\.[^.]+$/, '')
  return { id: v.id as string, key, left: put(key, `${base}_audio.flac`, `${base}_proxy.mp4`, `${base}_poster.jpg`) }
}
async function clip(videoId: string) {
  const [c] = await sql`INSERT INTO clips (video_id, start_ms, end_ms) VALUES (${videoId}, 0, 1000) RETURNING id`, out = `clips/${c.id}/output.mp4`
  await sql`UPDATE clips SET output_storage_path = ${out} WHERE id = ${c.id}`; await sql`INSERT INTO clip_thumbnails (clip_id) VALUES (${c.id})`
  return { id: c.id as string, left: put(out, `thumbs/${c.id}/cover.jpg`) }
}

test('a stock clip deleted while storage refused, and added again under its one name: the later sweep leaves all of it alone', opts, async () => {
  const { deleteVideos } = await import('./videos'), u = await user(), key = `raw/${u}/stock-pexels-123-abcdef12.mp4`, a = await video(u, key, 'asset', 'pexels:123')
  down(/^Delete/); await deleteVideos(u, [a.id]); up(); assert.ok((await noted()).includes(key))
  const b = await video(u, key, 'asset', 'pexels:123')
  // (its files as old as before: it is the row that says they are used)
  assert.equal(await files.deleteNoted(), 0); assert.equal(b.left().length, 4); assert.deepEqual(await noted(), [], 'and it is not on the list any more')
  await deleteVideos(u, [b.id]); assert.deepEqual(b.left(), [], 'deleted again, it goes')
})
test('put back while its row is not written yet (it is uploaded first): not deleted either', opts, async () => {
  const u = await user(), keys = [`raw/${u}/stock-pexels-5-abcdef12.mp4`, `audio/${u}/11111111-2222-3333-4444-555555555555--boom.mp3`], left = put(...keys, `raw/${u}/other.mp4`)
  await files.withFiles([...keys, `raw/${u}/other.mp4`], async () => {}); await new Promise(r => setTimeout(r, 1200)); put(...keys)
  await files.deleteNoted(); assert.deepEqual(left(), keys)
})
test('two videos with one file: it goes with the second', opts, async () => {
  const { deleteVideos } = await import('./videos'), u = await user(), a = await video(u), b = await video(u, a.key)
  await deleteVideos(u, [a.id]); assert.equal(b.left().length, 4)
  await deleteVideos(u, [b.id]); assert.deepEqual(b.left(), [])
})
test('the sweep starts on the live site only: a computer may point at the real database, with another storage', opts, async () => {
  const env = process.env as Record<string, string | undefined>, was = env.NODE_ENV, real = globalThis.setTimeout, every = globalThis.setInterval, log = console.log
  const starts = (mode: string) => {
    let n = 0; const fake = (() => { n++; return { unref() {} } }) as never
    env.NODE_ENV = mode; globalThis.setTimeout = fake; globalThis.setInterval = fake; console.log = () => {}
    try { files.startFileSweep() } finally { env.NODE_ENV = was; globalThis.setTimeout = real; globalThis.setInterval = every; console.log = log }
    return n
  }
  assert.deepEqual([starts('development'), starts('test'), starts('production')], [0, 0, 2])
})
test('storage quite down: what a video, a clip and an account leave there is all written down, folders too, and goes when it is back', opts, async () => {
  const { deleteVideos } = await import('./videos'), { deleteClips } = await import('./clips'), { purgeAccount } = await import('./account')
  const u = await user(), v = await video(u), c = await clip(v.id), w = await video(u), d = await clip(w.id)
  down(); await deleteVideos(u, [v.id]); await deleteClips(u, [d.id]); up()
  assert.deepEqual([v.left().length, c.left().length, d.left().length], [4, 2, 2])
  assert.equal(await files.deleteNoted(), 0); assert.deepEqual([v.left(), c.left(), d.left(), w.left().length], [[], [], [], 4], 'its other video is whole')
  const o = await user(), theirs = put(...FOLDERS(o))
  for (const how of ['down', 'up']) {
    const x = await user(), a = await video(x), b = await clip(a.id), more = put(...FOLDERS(x))
    if (how === 'down') down(); await purgeAccount(x); up()
    if (how === 'down') assert.equal(await files.deleteNoted(), 0)
    assert.deepEqual([a.left(), b.left(), more()], [[], [], []], how)
  }
  assert.equal(theirs().length, FOLDERS(o).length, 'another account keeps its own')
})
const FOLDERS = (u: string) => ['overlays', 'avatars', 'template-reels', 'audio', 'pro_edit_refs', 'pro_edit_clips'].map(f => `${f}/${u}/x.bin`)
test('an edit the video was one clip of, storage down: the finished reel stays, the rest goes later', opts, async () => {
  const { deleteVideos } = await import('./videos'), u = await user(), a = await video(u), b = await video(u)
  const [e] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status) VALUES (${a.id}, ${u}, ${sql.json([a.id, b.id])}, 'done') RETURNING id`, at = `pro_edits/${e.id}/`
  const left = put(`${at}final.mp4`, `${at}edit/0.mp4`, `${at}run.tar`, `${at}brief/p1.jpg`, `pro_edit_kept/${e.id}.tar`)
  down(); await deleteVideos(u, [b.id]); up(); await files.deleteNoted()
  assert.deepEqual(left(), [`${at}final.mp4`, `${at}edit/0.mp4`])
})
test('B-roll only a deleted clip used, and its song: they go later when storage refused; a song still used stays', opts, async () => {
  const { deleteClips } = await import('./clips'), u = await user(), v = await video(u), c = await clip(v.id), k = await clip(v.id), b = await video(u, undefined, 'asset')
  await sql`INSERT INTO overlays (clip_id, type, source_video_id, start_ms, end_ms) VALUES (${c.id}, 'video', ${b.id}, 0, 500)`
  const [mine, both, kit] = ['a', 'b', 'c'].map(n => `audio/${u}/${n}.mp3`), songs = put(mine, both, kit)
  for (const [id, s] of [[c.id, mine], [c.id, both], [k.id, both], [c.id, kit]]) await sql`INSERT INTO audio_tracks (clip_id, storage_path, start_ms) VALUES (${id}, ${s}, 0)`
  await sql`INSERT INTO brand_kits (user_id, name, data) VALUES (${u}, 'k', ${sql.json({ music: { path: kit } })})`
  down(/^Delete/); await deleteClips(u, [c.id]); up()
  assert.equal((await sql`SELECT 1 FROM videos WHERE id = ${b.id}`).length, 0); await files.deleteNoted()
  assert.deepEqual([b.left(), c.left(), k.left().length, songs()], [[], [], 2, [both, kit]])
})
test('a clip that could not be deleted keeps its files', opts, async () => {
  const { deleteClips } = await import('./clips'), u = await user(), v = await video(u), c = await clip(v.id)
  await sql.unsafe(`CREATE OR REPLACE FUNCTION stop_clip() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'stopped'; END $$; CREATE TRIGGER stop_clip BEFORE DELETE ON clips FOR EACH ROW EXECUTE FUNCTION stop_clip()`)
  try { await assert.rejects(deleteClips(u, [c.id]), /stopped/) } finally { await sql.unsafe('DROP TRIGGER stop_clip ON clips; DROP FUNCTION stop_clip()') }
  assert.equal(c.left().length, 2)
})
test('a profile photo taken away while storage refused goes later', opts, async () => {
  const { removePhoto } = await import('./account'), u = await user(), key = `avatars/${u}/me.jpg`, left = put(key); await sql`UPDATE users SET image = ${key} WHERE id = ${u}`
  down(/^Delete/); await removePhoto(u); up(); await files.deleteNoted(); assert.deepEqual(left(), [])
})
test('eight copies of the site making the table at the same moment: none fails', opts, async () => {
  const bad: string[] = [], postgres = (await import('postgres')).default, many = Array.from({ length: 8 }, () => postgres(process.env.DATABASE_URL!, { ssl: false, max: 1, onnotice: () => {} })); await Promise.all(many.map(m => m`SELECT 1`))
  try {
    for (let i = 0; i < 20; i++) { await sql`DROP TABLE IF EXISTS file_deletions`; bad.push(...(await Promise.allSettled(many.map(async m => files.makeTable(m as never)))).flatMap(r => r.status === 'rejected' ? [String(r.reason.code ?? r.reason)] : [])) }
  } finally { await Promise.all(many.map(m => m.end())); await files.makeTable(sql).catch(() => {}) }
  assert.deepEqual(bad, [])
})
test('storage that never answers: given up in time, asked a few times and not for every file', opts, async () => {
  const u = await user(), keys = Array.from({ length: 40 }, (_, i) => `thumbs/${u}${i}/`); let calls = 0; await files.withFiles(keys, async () => {})
  client.send = (_c: Cmd, o?: { abortSignal?: AbortSignal }) => { calls++; return new Promise((_ok, no) => { if (!o?.abortSignal) return no(new Error('no time limit')); no(new Error('timed out')) }) }
  assert.equal(await files.deleteNoted(), 40); assert.ok(calls <= 10, `${calls} calls`); assert.equal((await noted()).length, 40)
})
test('a folder is looked at once more some hours later, for what an upload under way still put there; then it is done with', opts, async () => {
  const { purgeAccount } = await import('./account'), u = await user(), late = `pro_edit_clips/${u}/late.mp4`; await purgeAccount(u); const left = put(late)
  await files.deleteNoted(); assert.equal(left().length, 1, 'not before its time')
  await sql`UPDATE file_deletions SET due_at = now()`; assert.equal(await files.deleteNoted(), 0); assert.deepEqual([left(), (await sql`SELECT 1 FROM file_deletions`).length], [[], 0])
})
test('storage hangs: the next round does not start beside the one that still waits', opts, async () => {
  const env = process.env as Record<string, string | undefined>, was = env.NODE_ENV, real = globalThis.setTimeout, every = globalThis.setInterval; let run = () => {}, calls = 0, free = () => {}
  await files.withFiles([`raw/${randomUUID()}.mp4`], async () => {}); const hang = new Promise<void>(ok => { free = ok })
  client.send = async () => { calls++; await hang; return {} }
  globalThis.setTimeout = ((f: () => void) => { run = f; return { unref() {} } }) as never; globalThis.setInterval = (() => ({ unref() {} })) as never; env.NODE_ENV = 'production'
  try { files.startFileSweep() } finally { globalThis.setTimeout = real; globalThis.setInterval = every; env.NODE_ENV = was }
  const rest = () => new Promise(r => setTimeout(r, 300))
  run(); await rest(); run(); run(); await rest(); assert.equal(calls, 1)
  free(); await rest(); assert.deepEqual(await noted(), []); await files.withFiles([`raw/${randomUUID()}.mp4`], async () => {}); run(); await rest(); assert.equal(calls, 2, 'and it goes on afterwards')
})
