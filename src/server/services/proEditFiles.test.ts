import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'

// What Pro edit keeps in storage goes with its video, and with the account. The site's tables on a local Postgres, storage pretended:
//   DB_SSL=off DATABASE_URL=postgresql://postgres:local@127.0.0.1:5433/shortcut_local npx tsx --test src/server/services/proEditFiles.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')
const opts = { skip: LOCAL ? false : 'needs a local DATABASE_URL' }
let sql: typeof import('@/lib/db').default, r2: FakeR2
const users: string[] = []
before(async () => { if (LOCAL) { r2 = await startFakeR2(); useLocalTestSettings(r2); sql = (await import('@/lib/db')).default } })
after(async () => { if (LOCAL) { await sql`DELETE FROM users WHERE id = ANY(${users})`; await sql.end({ timeout: 5 }); await r2.close() } })

const FILES = ['final.mp4', 'edit/0_main.mp4', 'elements.json', 'frames.png', 'montage_state.json', 'looked.json', 'run.tar', 'which/1.jpg', 'brief/p1.jpg']
const user = async () => { const [u] = await sql`INSERT INTO users (email, plan) VALUES (${`files-${randomUUID()}@example.test`}, 'starter') RETURNING id`; users.push(u.id); return u.id as string }
const video = async (u: string) => (await sql`INSERT INTO videos (user_id, source_type, title, status, storage_path) VALUES (${u}, 'upload', 'x', 'ready', ${`raw/${randomUUID()}.mp4`}) RETURNING id`)[0].id as string
async function edit(u: string, videos: string[]) {
  const [e] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status) VALUES (${videos[0]}, ${u}, ${sql.json(videos)}, 'done') RETURNING id`, id = e.id as string
  for (const f of FILES) r2.put(`pro_edits/${id}/${f}`)
  r2.put(`pro_edit_kept/${id}.tar`)
  return { id, left: () => [...r2.files.keys()].filter(k => k.includes(id)).map(k => k.replace(`pro_edits/${id}/`, '')).sort() }
}
const ALL = (id: string) => [...FILES, `pro_edit_kept/${id}.tar`].sort()

test('a deleted video takes all that its edits kept; an edit it was only one clip of keeps the finished reel', opts, async () => {
  const { deleteVideos } = await import('./videos'), u = await user(), [a, b, c] = [await video(u), await video(u), await video(u)]
  const first = await edit(u, [a, b]), second = await edit(u, [b, a]), other = await edit(u, [c])
  await deleteVideos(u, [a])
  assert.deepEqual([first.left(), second.left(), other.left()], [['edit/0_main.mp4'], ['edit/0_main.mp4', 'elements.json', 'final.mp4', 'frames.png'], ALL(other.id)], 'the reel opened in the editor is a video of its own')
  await assert.rejects(deleteVideos(u, [a]), { status: 404 })   // (pressed again)
  assert.deepEqual(other.left(), ALL(other.id))
})
test('a deleted account takes all of its edits\' files, and nobody else\'s', opts, async () => {
  const { purgeAccount } = await import('./account'), u = await user(), o = await user(), mine = await edit(u, [await video(u)]), theirs = await edit(o, [await video(o)])
  await purgeAccount(u); await purgeAccount(u)
  assert.deepEqual([mine.left(), theirs.left()], [[], ALL(theirs.id)])
})
test('storage that cannot be listed does not stop a video from being deleted', opts, async () => {
  const { deleteVideos } = await import('./videos'), { proEditKeys } = await import('./proEditFiles'), u = await user(), v = await video(u), e = await edit(u, [v])
  const { r2: client } = await import('@/lib/r2'), send = client.send.bind(client)
  client.send = (async (c: { constructor: { name: string } }) => { if (c.constructor.name === 'ListObjectsV2Command') throw new Error('down'); return send(c as never) }) as never
  try { assert.deepEqual(await proEditKeys(u, [v]), [`pro_edit_kept/${e.id}.tar`]); await deleteVideos(u, [v]) } finally { client.send = send as never }
  assert.equal((await sql`SELECT 1 FROM videos WHERE id = ${v}`).length, 0)
})
