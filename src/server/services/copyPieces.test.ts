import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { copyPiecesGet, copyPiecesPost, copyRangeOn, getCopyPieces, requestCopyPieces, ensureCopyPiecesSchema, COPY_PIECES_SQL, type CopyDeps } from './copyPieces'

const VID = '11111111-2222-3333-4444-555555555555'
const OWNER = 'owner-1'

type Row = Record<string, unknown>
/** A stand-in for postgres.js: answers by the query's text, records every query with its values */
function fakeDeps(state: { video?: Row | null; pieces?: Row[]; failInsert?: boolean }) {
  const log: Array<{ q: string; v: unknown[] }> = []
  let nextId = 1
  const pieces = state.pieces ?? []
  const db = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join('?').replace(/\s+/g, ' ').trim()
    log.push({ q, v: values })
    if (/^CREATE|^ALTER/.test(q)) return Promise.resolve([])
    if (q.startsWith('SELECT id, user_id, status, storage_path')) return Promise.resolve(state.video ? [state.video] : [])
    if (q.startsWith('SELECT id, start_ms, end_ms, height, status, r2_key FROM copy_pieces')) {
      const [, from, to] = [values[0], values[2], values[1]] as [string, number, number]
      return Promise.resolve(pieces.filter(p => (p.start_ms as number) < (to as number) && (p.end_ms as number) > (from as number)))
    }
    if (q.startsWith('UPDATE copy_pieces SET last_opened_at')) return Promise.resolve([])
    if (q.startsWith('INSERT INTO copy_pieces')) {
      const [, s, e, h] = values as [string, number, number, number]
      const had = pieces.find(p => p.start_ms === s && p.end_ms === e && p.height === h)
      if (had && had.status !== 'failed') return Promise.resolve([])
      const id = had ? (had.id as string) : `piece-${nextId++}`
      if (had) had.status = 'queued'
      else pieces.push({ id, start_ms: s, end_ms: e, height: h, status: 'queued', r2_key: null })
      return Promise.resolve([{ id }])
    }
    if (q.startsWith('INSERT INTO jobs')) return state.failInsert ? Promise.reject(new Error('boom')) : Promise.resolve([{ id: 'job' }])
    throw new Error(`unexpected query: ${q}`)
  }) as unknown as CopyDeps['db']
  ;(db as unknown as { json: (v: unknown) => unknown }).json = (v: unknown) => v
  ;(db as unknown as { unsafe: (q: string) => Promise<unknown> }).unsafe = (q: string) => { log.push({ q: q.replace(/\s+/g, ' ').trim(), v: [] }); return Promise.resolve([]) }
  const deps: CopyDeps = { db, sign: async key => `https://signed/${key}` }
  return { deps, log, pieces }
}

const readyVideo = { id: VID, user_id: OWNER, status: 'ready', storage_path: 'u/v.mp4', duration_ms: 600_000, stock_ref: null }

let saved: string | undefined
beforeEach(() => { saved = process.env.COPY_MODE })
afterEach(() => { if (saved === undefined) delete process.env.COPY_MODE; else process.env.COPY_MODE = saved })

test('switch unset or full → range off (the API stays inert: today)', () => {
  delete process.env.COPY_MODE
  assert.equal(copyRangeOn(), false)
  process.env.COPY_MODE = 'full'
  assert.equal(copyRangeOn(), false)
  process.env.COPY_MODE = 'range'
  assert.equal(copyRangeOn(), true)
})

test('the table is made add-only, exactly as the contract says', async () => {
  const { deps, log } = fakeDeps({})
  await ensureCopyPiecesSchema(deps.db)
  assert.match(COPY_PIECES_SQL, /CREATE TABLE IF NOT EXISTS copy_pieces/)
  assert.match(COPY_PIECES_SQL, /unique \(video_id, start_ms, end_ms, height\)/i)
  assert.match(COPY_PIECES_SQL, /check \(status in \('queued', 'making', 'ready', 'failed'\)\)/i)
  assert.equal(log.length, 1)
  assert.ok(log.every(l => /IF NOT EXISTS/.test(l.q)))
  assert.ok(!log.some(l => /DROP|RENAME|ALTER COLUMN/i.test(l.q)))
})

test('not the owner, or no such video → 404 for both GET and POST', async () => {
  const { deps } = fakeDeps({ video: { ...readyVideo, user_id: 'someone-else' } })
  await assert.rejects(getCopyPieces(OWNER, VID, 0, 60_000, deps), (e: { status?: number }) => e.status === 404)
  await assert.rejects(requestCopyPieces(OWNER, VID, { from_ms: 0, to_ms: 60_000 }, deps), (e: { status?: number }) => e.status === 404)
  const none = fakeDeps({ video: null })
  await assert.rejects(getCopyPieces(OWNER, VID, 0, 60_000, none.deps), (e: { status?: number }) => e.status === 404)
})

test('GET: ready pieces get a signed link and their last_opened_at bumped; others no link', async () => {
  const { deps, log } = fakeDeps({
    video: readyVideo,
    pieces: [
      { id: 'a', start_ms: 0, end_ms: 60_000, height: 1080, status: 'ready', r2_key: 'u/v_copy_0_60000_1080.mp4' },
      { id: 'b', start_ms: 60_000, end_ms: 120_000, height: 1080, status: 'making', r2_key: null },
      { id: 'c', start_ms: 300_000, end_ms: 360_000, height: 1080, status: 'ready', r2_key: 'far' },
    ],
  })
  const r = await getCopyPieces(OWNER, VID, 30_000, 90_000, deps)
  assert.deepEqual(r.pieces, [
    { start_ms: 0, end_ms: 60_000, height: 1080, status: 'ready', url: 'https://signed/u/v_copy_0_60000_1080.mp4' },
    { start_ms: 60_000, end_ms: 120_000, height: 1080, status: 'making' },
  ])
  const bump = log.find(l => l.q.startsWith('UPDATE copy_pieces SET last_opened_at'))
  assert.ok(bump)
  assert.deepEqual(bump.v[0], ['a'])
})

test('GET with nothing ready does not write', async () => {
  const { deps, log } = fakeDeps({ video: readyVideo, pieces: [] })
  assert.deepEqual((await getCopyPieces(OWNER, VID, 0, 60_000, deps)).pieces, [])
  assert.ok(!log.some(l => l.q.startsWith('UPDATE')))
})

test('POST: missing pieces inserted queued and one proxy range job each, nearest the playhead first', async () => {
  const { deps, log } = fakeDeps({
    video: readyVideo,
    pieces: [{ id: 'x', start_ms: 60_000, end_ms: 120_000, height: 1080, status: 'making', r2_key: null }],
  })
  const r = await requestCopyPieces(OWNER, VID, { from_ms: 70_000, to_ms: 190_000, at_ms: 130_000 }, deps)
  assert.deepEqual(r.queued, [
    { start_ms: 120_000, end_ms: 180_000, height: 1080 },
    { start_ms: 180_000, end_ms: 240_000, height: 1080 },
  ])
  const jobs = log.filter(l => l.q.startsWith('INSERT INTO jobs'))
  assert.equal(jobs.length, 2)
  assert.match(jobs[0].q, /'proxy'/)
  assert.deepEqual(jobs[0].v[0], { video_id: VID, range: { start_ms: 120_000, end_ms: 180_000 }, height: 1080, piece_id: 'piece-1' })
  // (one job per piece: not when one is already queued or running for it)
  assert.match(jobs[0].q, /NOT EXISTS/)
  assert.match(jobs[0].q, /payload->>'piece_id'/)
})

test('POST: the last piece is shorter; 720 asked for on a slow connection is its own row', async () => {
  const { deps } = fakeDeps({ video: { ...readyVideo, duration_ms: 150_500 } })
  const r = await requestCopyPieces(OWNER, VID, { from_ms: 100_000, to_ms: 400_000, height: 720 }, deps)
  assert.deepEqual(r.queued, [
    { start_ms: 60_000, end_ms: 120_000, height: 720 },
    { start_ms: 120_000, end_ms: 150_500, height: 720 },
  ])
})

test('POST: a failed piece is queued again (alone); ready / queued ones are not', async () => {
  const { deps, log } = fakeDeps({
    video: readyVideo,
    pieces: [
      { id: 'f', start_ms: 0, end_ms: 60_000, height: 1080, status: 'failed', r2_key: null },
      { id: 'r', start_ms: 60_000, end_ms: 120_000, height: 1080, status: 'ready', r2_key: 'k' },
    ],
  })
  const r = await requestCopyPieces(OWNER, VID, { from_ms: 0, to_ms: 120_000 }, deps)
  assert.deepEqual(r.queued, [{ start_ms: 0, end_ms: 60_000, height: 1080 }])
  assert.equal(log.filter(l => l.q.startsWith('INSERT INTO jobs')).length, 1)
})

test('POST: bad body → 400; a video not uploaded yet, a stock video or no length → 409', async () => {
  const { deps } = fakeDeps({ video: readyVideo })
  await assert.rejects(requestCopyPieces(OWNER, VID, { from_ms: 10, to_ms: 5 }, deps), (e: { status?: number }) => e.status === 400)
  for (const v of [{ ...readyVideo, status: 'uploading' }, { ...readyVideo, stock_ref: 'pixabay:1' }, { ...readyVideo, duration_ms: null }, { ...readyVideo, storage_path: null }]) {
    const f = fakeDeps({ video: v })
    await assert.rejects(requestCopyPieces(OWNER, VID, { from_ms: 0, to_ms: 60_000 }, f.deps), (e: { status?: number }) => e.status === 409)
  }
})

test('POST: a range past the end queues nothing', async () => {
  const { deps, log } = fakeDeps({ video: readyVideo })
  const r = await requestCopyPieces(OWNER, VID, { from_ms: 700_000, to_ms: 800_000 }, deps)
  assert.deepEqual(r.queued, [])
  assert.ok(!log.some(l => l.q.startsWith('INSERT')))
})

test('switch unset (or full): GET answers { pieces: [], mode: "full" }, POST 409, and the database is never touched', async () => {
  for (const v of [undefined, 'full', 'nonsense']) {
    if (v === undefined) delete process.env.COPY_MODE; else process.env.COPY_MODE = v
    const { deps, log } = fakeDeps({ video: readyVideo })
    assert.deepEqual(await copyPiecesGet(OWNER, VID, new URLSearchParams('from_ms=0&to_ms=60000'), deps), { status: 200, body: { pieces: [], mode: 'full' } })
    const post = await copyPiecesPost(OWNER, VID, { from_ms: 0, to_ms: 60_000 }, deps)
    assert.equal(post.status, 409)
    assert.equal(log.length, 0)
  }
})

test('switch range: GET reads from_ms / to_ms from the query and answers mode range; POST answers the queued pieces', async () => {
  process.env.COPY_MODE = 'range'
  const { deps } = fakeDeps({
    video: readyVideo,
    pieces: [{ id: 'a', start_ms: 0, end_ms: 60_000, height: 1080, status: 'ready', r2_key: 'k' }],
  })
  const g = await copyPiecesGet(OWNER, VID, new URLSearchParams('from_ms=120000&to_ms=180000'), deps)
  assert.deepEqual(g, { status: 200, body: { pieces: [], mode: 'range' } })
  const all = await copyPiecesGet(OWNER, VID, new URLSearchParams(''), deps)
  assert.equal((all.body as { pieces: unknown[] }).pieces.length, 1)
  const bad = await copyPiecesGet(OWNER, VID, new URLSearchParams('from_ms=abc'), deps)
  assert.equal(bad.status, 400)
  const p = await copyPiecesPost(OWNER, VID, { from_ms: 60_000, to_ms: 90_000 }, deps)
  assert.deepEqual(p, { status: 200, body: { queued: [{ start_ms: 60_000, end_ms: 120_000, height: 1080 }], mode: 'range' } })
})
