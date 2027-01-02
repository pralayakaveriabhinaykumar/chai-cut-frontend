import { test, after } from 'node:test'
import assert from 'node:assert/strict'

// Needs a local database: DATABASE_URL (…@127.0.0.1:5439/rp) DB_SSL=off
const local = ['127.0.0.1', 'localhost'].includes(URL.parse(process.env.DATABASE_URL ?? '')?.hostname ?? '')
const live = { skip: local ? false : 'DATABASE_URL is not a local database' }
const ids: string[] = []
const sqlOf = async () => (await import('@/lib/db')).default
after(async () => {
  if (!local) return
  const sql = await sqlOf()
  await sql`DELETE FROM jobs WHERE payload->>'jobs_test' = 'true'`
  for (const id of ids) await sql`DELETE FROM users WHERE id = ${id}`
  await sql.end({ timeout: 2 })
})

test('the wait grows with the work: 4 s at first, 20 s at most', async () => {
  const { askAgain } = await import('./jobs')
  assert.deepEqual([0, 60_000, 3_600_000, -5].map(askAgain), [4000, 7000, 20_000, 4000])
})

test('five running jobs in one answer and one question; only theirs; the mark moves when one does', live, async () => {
  const sql = await sqlOf()
  const { runningJobs } = await import('./jobs')
  const { RunningJobs } = await import('./contract')
  const mk = async () => { const [u] = await sql`INSERT INTO users (email) VALUES (${`jobs-${crypto.randomUUID()}@x.test`}) RETURNING id`; ids.push(u.id as string); return u.id as string }
  const me = await mk(), other = await mk()
  const video = async (who: string, status: string) => (await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${who}, 'upload', 'v', ${status}) RETURNING id`)[0].id as string
  const job = async (type: string, payload: object, status = 'processing') => (await sql`INSERT INTO jobs (type, payload, status) VALUES (${type}, ${sql.json({ ...payload, jobs_test: true })}, ${status}) RETURNING id`)[0].id as string
  const clip = async (v: string) => (await sql`INSERT INTO clips (video_id, start_ms, end_ms, status) VALUES (${v}, 0, 30000, 'rendering') RETURNING id`)[0].id as string
  const none = await runningJobs(me)
  assert.deepEqual([none.jobs, none.askAgainMs], [[], null])

  const ready = await video(me, 'ready'), reading = await video(me, 'transcribing'), coming = await video(me, 'uploaded'), theirs = await video(other, 'transcribing')
  await job('transcribe', { video_id: reading }); await job('transcribe', { video_id: theirs })
  const [run] = await sql`INSERT INTO ai_edit_jobs (video_id, clip_count, status, progress, stage) VALUES (${ready}, 3, 'running', 40, ${sql.json({ text: 'Framing' })}) RETURNING id`
  await job('ai_edit', { ai_edit_job_id: run.id, video_id: ready })
  const c1 = await clip(ready), c2 = await clip(ready), c3 = await clip(theirs)
  const e1 = await job('render', { clip_id: c1 }); await job('render', { clip_id: c2 }, 'queued'); await job('render', { clip_id: c3 })
  await job('transcribe', { video_id: ready, clip_id: c1 })   // (a clip's captions: not a reading of the video)

  const a = RunningJobs.parse(await runningJobs(me))
  assert.deepEqual(a.jobs.map(j => j.kind).sort(), ['clips', 'export', 'export', 'reading', 'reading'])
  assert.deepEqual(a.jobs.filter(j => j.kind === 'reading').map(j => j.videoId).sort(), [reading, coming].sort())
  const made = a.jobs.find(j => j.kind === 'clips')!
  assert.deepEqual([made.progress, made.stage], [40, 'Framing'])
  assert.equal(a.jobs.find(j => j.clipId === c2)!.status, 'queued')
  assert.ok(a.askAgainMs! >= 4000 && a.askAgainMs! < 5000)

  await sql`UPDATE ai_edit_jobs SET progress = 60 WHERE id = ${run.id}`
  assert.equal((await runningJobs(me)).mark, a.mark, 'progress alone: the page need not be asked again')
  await sql`UPDATE jobs SET status = 'done' WHERE id = ${e1}`
  const b = await runningJobs(me)
  assert.equal(b.jobs.length, 4); assert.notEqual(b.mark, a.mark)
})
