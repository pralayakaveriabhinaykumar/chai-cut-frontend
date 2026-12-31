import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'

// The creator's own song goes with its video and with the account, by the site's real deletions. The site's tables on a local Postgres:
//   DB_SSL=off DATABASE_URL=postgresql://postgres:local@127.0.0.1:5433/shortcut_local npx tsx --test src/server/services/talkSong.delete.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local DATABASE_URL' }
let sql: typeof import('@/lib/db').default, r2: FakeR2
const users: string[] = []
before(async () => { if (LOCAL) { r2 = await startFakeR2(); useLocalTestSettings(r2); sql = (await import('@/lib/db')).default } })
after(async () => { if (LOCAL) { await sql`DELETE FROM users WHERE id = ANY(${users})`; await sql.end({ timeout: 5 }); await r2.close() } })

/** An account with a song waiting to be used, and one video with an edit that has the song */
async function person() {
  const [{ id: u }] = await sql`INSERT INTO users (email, plan) VALUES (${`song-${randomUUID()}@example.test`}, 'starter') RETURNING id`; users.push(u)
  const [v] = await sql`INSERT INTO videos (user_id, source_type, title, status, storage_path) VALUES (${u}, 'upload', 'x', 'ready', ${`raw/${u}/1.mp4`}) RETURNING id`
  const [e] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, status, result) VALUES (${v.id}, ${u}, 'done', '{"song": {"name": "A", "on": true}}') RETURNING id`
  const sent = `pro_edit_songs/${u}/${randomUUID()}.mp3`, loose = `pro_edit_songs/${u}/${randomUUID()}.mp3`, kept = `pro_edits/${e.id}/run.tar`
  const [j] = await sql`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${sql.json({ pro_edit_job_id: e.id, song_key: sent })}, 'done') RETURNING id`
  for (const k of [`raw/${u}/1.mp4`, sent, loose, kept]) r2.put(k)
  return { u: u as string, v: v.id as string, job: j.id as string, left: () => [sent, loose, kept].map(k => r2.files.has(k)) }
}
test('a deleted video takes its edits\' song; a deleted account takes every song; nobody else\'s is touched', opts, async () => {
  const { deleteVideos } = await import('./videos'), { purgeAccount } = await import('./account'), a = await person(), b = await person(), c = await person()
  await deleteVideos(a.u, [a.v]); await purgeAccount(b.u)
  assert.deepEqual([a.left(), b.left(), c.left()], [[false, true, false], [false, false, false], [true, true, true]])
  assert.equal((await sql`SELECT 1 FROM videos WHERE id = ${a.v}`).length + (await sql`SELECT 1 FROM users WHERE id = ${b.u}`).length, 0)
  await sql`DELETE FROM jobs WHERE id = ANY(${[a.job, b.job, c.job]})`
})
