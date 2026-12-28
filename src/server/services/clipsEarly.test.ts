import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  clipsEarlyOn, fileIn, mayStartEarlyFor, mayStartEarly, transcriptComplete, resumeParkedClips, momentsOf,
  earlyMoments, exportWaitsForUpload, resetClipsEarlySchemaForTests,
} from './clipsEarly'

/** A stand-in for the postgres tagged template: records each query, answers from `answers` in turn */
function fakeSql(answers: unknown[][] = []) {
  const calls: Array<{ text: string; values: unknown[] }> = []
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join('$').replace(/\s+/g, ' ').trim(), values })
    return Promise.resolve(answers.shift() ?? [])
  }) as unknown as typeof import('@/lib/db').default & { calls: typeof calls }
  ;(sql as unknown as { calls: typeof calls }).calls = calls
  return sql as typeof sql & { calls: typeof calls }
}
const ON = { CLIPS_BEFORE_UPLOAD: 'on' }
const SCHEMA = [[], [], []] // the three ALTER/CREATE answers of ensureClipsEarlySchema
beforeEach(() => resetClipsEarlySchemaForTests())

test('CLIPS_BEFORE_UPLOAD: only "on" is on', () => {
  assert.equal(clipsEarlyOn({}), false)
  assert.equal(clipsEarlyOn({ CLIPS_BEFORE_UPLOAD: '' }), false)
  assert.equal(clipsEarlyOn({ CLIPS_BEFORE_UPLOAD: 'true' }), false)
  assert.equal(clipsEarlyOn(ON), true)
})

test('the file is in only when ready with a storage path', () => {
  assert.equal(fileIn({ status: 'ready', storage_path: 'raw/u/a.mp4' }), true)
  assert.equal(fileIn({ status: 'uploading', storage_path: 'raw/u/a.mp4' }), false)
  assert.equal(fileIn({ status: 'ready', storage_path: null }), false)
  assert.equal(fileIn(null), false)
})

test('early start: on + storage path + complete transcript + video alive', () => {
  const up = { status: 'uploading', storage_path: 'raw/u/a.mp4' }
  assert.equal(mayStartEarlyFor({ on: true, video: up, transcriptComplete: true }), true)
  assert.equal(mayStartEarlyFor({ on: false, video: up, transcriptComplete: true }), false)
  assert.equal(mayStartEarlyFor({ on: true, video: up, transcriptComplete: false }), false)
  assert.equal(mayStartEarlyFor({ on: true, video: { ...up, storage_path: null }, transcriptComplete: true }), false)
  assert.equal(mayStartEarlyFor({ on: true, video: { ...up, status: 'failed' }, transcriptComplete: true }), false)
  assert.equal(mayStartEarlyFor({ on: true, video: { ...up, status: 'awaiting_ok' }, transcriptComplete: true }), false)
  // a ready video takes today's path (not "early")
  assert.equal(mayStartEarlyFor({ on: true, video: { ...up, status: 'ready' }, transcriptComplete: true }), false)
})

test('switch unset: mayStartEarly says no without a single query (createAutoClips refuses as today)', async () => {
  const sql = fakeSql()
  assert.equal(await mayStartEarly('v1', { status: 'uploading', storage_path: 'raw/u/a.mp4' }, {}, sql), false)
  assert.equal(sql.calls.length, 0)
})

test('switch on: a complete transcript lets Make my clips start before the upload ends', async () => {
  const sql = fakeSql([...SCHEMA, [{ whole_video: true }]])
  assert.equal(await mayStartEarly('v1', { status: 'uploading', storage_path: 'raw/u/a.mp4' }, ON, sql), true)
  assert.match(sql.calls[3].text, /SELECT whole_video FROM transcripts WHERE video_id = \$ ORDER BY created_at DESC LIMIT 1/)
  resetClipsEarlySchemaForTests()
  const partial = fakeSql([...SCHEMA, [{ whole_video: false }]])
  assert.equal(await mayStartEarly('v1', { status: 'uploading', storage_path: 'raw/u/a.mp4' }, ON, partial), false)
  assert.equal(await transcriptComplete('v1', fakeSql([[]])), false)
})

test('resume on ingest/complete: off → no query; on → one statement takes each parked run once and queues it', async () => {
  const off = fakeSql()
  assert.equal(await resumeParkedClips('v1', {}, off), 0)
  assert.equal(off.calls.length, 0)
  const sql = fakeSql([...SCHEMA, [{ id: 'job-1' }]])
  assert.equal(await resumeParkedClips('v1', ON, sql), 1)
  const q = sql.calls[3]
  assert.match(q.text, /UPDATE ai_edit_jobs a SET waiting_for_video = NULL/)
  assert.match(q.text, /a\.status = 'running'/)
  assert.match(q.text, /v\.status = 'ready' AND v\.storage_path IS NOT NULL/)
  assert.match(q.text, /INSERT INTO jobs \(type, payload, status\) SELECT 'ai_edit', resume_payload, 'queued' FROM taken/)
  assert.deepEqual(q.values, ['v1'])
})

test('resume never throws (the upload must still finish)', async () => {
  const broken = ((() => Promise.reject(new Error('db down'))) as unknown) as typeof import('@/lib/db').default
  assert.equal(await resumeParkedClips('v1', ON, broken), 0)
})

test('moments found are read from the worker\'s saved picks, in time order, bad ones dropped', () => {
  assert.deepEqual(momentsOf([
    { start_ms: 90_000, end_ms: 120_000, title: 'Second', reason: 'funny', summary: 'x' },
    { start_ms: 1_000, end_ms: 31_000, title: ' First ', reason: '' },
    { start_ms: 5, end_ms: 5 },
    null,
    { start_ms: 'a', end_ms: 3 },
  ]), [
    { start_ms: 1_000, end_ms: 31_000, title: 'First', reason: null },
    { start_ms: 90_000, end_ms: 120_000, title: 'Second', reason: 'funny' },
  ])
  assert.deepEqual(momentsOf(null), [])
})

test('the clip board\'s early moments: off → null without a query; on → waiting + moments', async () => {
  const off = fakeSql()
  assert.equal(await earlyMoments('j1', {}, off), null)
  assert.equal(off.calls.length, 0)
  const sql = fakeSql([[{ waiting: true, found: [{ start_ms: 0, end_ms: 30_000, title: 'Hi' }] }]])
  assert.deepEqual(await earlyMoments('j1', ON, sql), { waiting: true, moments: [{ start_ms: 0, end_ms: 30_000, title: 'Hi', reason: null }] })
  assert.match(sql.calls[0].text, /to_jsonb\(j\)->>'waiting_for_video'/)
  assert.deepEqual(await earlyMoments('j1', ON, fakeSql([[{ waiting: false, found: null }]])), { waiting: false, moments: [] })
})

test('export waits for the upload only with the switch on', () => {
  assert.equal(exportWaitsForUpload({ status: 'uploading', storage_path: 'raw/a.mp4' }, {}), false)
  assert.equal(exportWaitsForUpload({ status: 'uploading', storage_path: 'raw/a.mp4' }, ON), true)
  assert.equal(exportWaitsForUpload({ status: 'ready', storage_path: 'raw/a.mp4' }, ON), false)
  // (a row read without its status: as today)
  assert.equal(exportWaitsForUpload({}, ON), false)
})
