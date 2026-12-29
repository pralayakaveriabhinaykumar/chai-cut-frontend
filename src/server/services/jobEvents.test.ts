import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Timing events (spec 015 stage 0, T001): the website's steps (upload start, upload end) in job_events, the worker's
// table too. Nothing real is reached: the database is a stand-in.
type Call = { text: string; values: unknown[] }
let calls: Call[] = []
let answer: () => Promise<unknown[]> = async () => []
;(global as unknown as { _sql: unknown })._sql = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => {
  calls.push({ text: strings.join('$'), values }); return answer()
}, {})

const load = () => import('./jobEvents')
const was = process.env.JOB_EVENTS
afterEach(async () => {
  calls = []; answer = async () => []
  if (was === undefined) delete process.env.JOB_EVENTS; else process.env.JOB_EVENTS = was
  ;(await load()).resetJobEventsForTest()
})
const VIDEO = '00000000-0000-4000-8000-00000000e001'
const inserts = () => calls.filter(c => /INSERT INTO job_events/.test(c.text))
const settle = () => new Promise(r => setTimeout(r, 20))

test('switch unset (today): no SQL at all — no table made, no event written', async () => {
  delete process.env.JOB_EVENTS
  const { recordEvent, uploadEvent } = await load()
  await recordEvent({ videoId: VIDEO, step: 'upload', status: 'end' })
  uploadEvent('start', { key: 'raw/u/1-abc.mp4', bytes: 10 })
  uploadEvent('end', { videoId: VIDEO, key: 'raw/u/1-abc.mp4', bytes: 10 })
  await settle()
  assert.equal(calls.length, 0)
  process.env.JOB_EVENTS = 'true'
  await recordEvent({ step: 'upload', status: 'start' })
  assert.equal(calls.length, 0)
})

test('switch on: the table is made once, then each call writes exactly one event', async () => {
  process.env.JOB_EVENTS = 'on'
  const { recordEvent } = await load()
  await recordEvent({ videoId: VIDEO, step: 'upload', status: 'end', meta: { bytes: 5 } })
  await recordEvent({ step: 'upload', status: 'start' })
  const made = calls.filter(c => /CREATE TABLE IF NOT EXISTS job_events/.test(c.text))
  assert.equal(made.length, 1)
  assert.match(made[0].text, /status IN \('start', 'end', 'failed', 'retry'\)/)
  assert.equal(calls.filter(c => /CREATE INDEX IF NOT EXISTS job_events_video_at_idx ON job_events \(video_id, at\)/.test(c.text)).length, 1)
  assert.equal(inserts().length, 2)
  assert.deepEqual(inserts()[0].values, [VIDEO, null, 'upload', 'end', '{"bytes":5}'])
  // not a uuid: kept out of the uuid column instead of failing the insert
  calls = []
  await recordEvent({ videoId: 'x', jobId: 'y', step: 'upload', status: 'failed' })
  assert.deepEqual(inserts()[0].values.slice(0, 2), [null, null])
})

test('an upload\'s start and end: one event each, joined by the file\'s own name (never the user\'s id or file name)', async () => {
  process.env.JOB_EVENTS = 'on'
  const { uploadEvent } = await load()
  uploadEvent('start', { key: `raw/${VIDEO}/1766770000000-ab12cd34.mov`, bytes: 1234 })
  uploadEvent('end', { videoId: VIDEO, key: `raw/${VIDEO}/1766770000000-ab12cd34.mov`, bytes: 1234, asset: true })
  await settle()
  const [s, e] = inserts()
  assert.deepEqual(s.values, [null, null, 'upload', 'start', '{"file":"1766770000000-ab12cd34.mov","bytes":1234}'])
  assert.deepEqual(e.values, [VIDEO, null, 'upload', 'end', '{"file":"1766770000000-ab12cd34.mov","bytes":1234,"asset":true}'])
})

test('a database that throws (at once, or later; the table not made) never throws out, and is logged once', async () => {
  process.env.JOB_EVENTS = 'on'
  const { recordEvent, uploadEvent } = await load()
  const logged: unknown[] = []
  const warn = console.warn
  console.warn = (...a: unknown[]) => { logged.push(a) }
  try {
    answer = async () => { throw new Error('database down') }
    await recordEvent({ step: 'upload', status: 'start' })
    uploadEvent('end', { videoId: VIDEO, key: 'raw/u/1-a.mp4', bytes: 1 })
    answer = () => { throw new Error('thrown at once') }
    await recordEvent({ step: 'upload', status: 'end' })
    uploadEvent(null as never, null as never)
    await settle()
  } finally { console.warn = warn }
  assert.equal(logged.length, 1)
  // the table is tried again next time (it may have been a dropped connection)
  answer = async () => []
  calls = []
  await recordEvent({ step: 'upload', status: 'start' })
  assert.equal(inserts().length, 1)
})

test('the upload code writes each step once: start where an upload is signed to begin, end where its video is made', () => {
  const src = readFileSync(join(process.cwd(), 'src/server/services/ingest.ts'), 'utf8')
  assert.equal(src.split("uploadEvent('start'").length - 1, 1)
  assert.equal(src.split("uploadEvent('end'").length - 1, 1)
  // start: just before the signed start is handed back; end: just before the new video is answered
  assert.match(src, /uploadEvent\('start'[^\n]*\n\s*return \{ url, key, headers/)
  assert.match(src, /uploadEvent\('end'[^\n]*\n\s*return \{ video_id: video\.id/)
})
