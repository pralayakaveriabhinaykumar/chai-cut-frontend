import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { measure, trueLength } from './measure'

// Our server measures every upload (plan task 2.5). With a local Postgres, the whole finish of an upload too:
//   DATABASE_URL=postgresql://postgres@127.0.0.1:5439/x DB_SSL=off npx tsx --test src/server/services/measure.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '')
const db = { skip: LOCAL ? false : 'needs a local database' }
Object.assign(process.env, { CREDITS_MODE: 'on', CREDITS_FREE_SIGNUP: '0', R2_ENDPOINT: 'http://127.0.0.1:9', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x' })
const MIN = 60_000

const box = (type: string, body: Buffer, long = false) => {
  const h = Buffer.alloc(long ? 16 : 8)
  h.writeUInt32BE(long ? 1 : body.length + 8, 0); h.write(type, 4, 'latin1')
  if (long) h.writeBigUInt64BE(BigInt(body.length + 16), 8)
  return Buffer.concat([h, body])
}
const mvhd = (ms: number, v1 = false) => {
  const b = Buffer.alloc(v1 ? 112 : 100); b[0] = v1 ? 1 : 0
  if (v1) { b.writeUInt32BE(600, 20); b.writeBigUInt64BE(BigInt(ms * 0.6), 24) } else { b.writeUInt32BE(600, 12); b.writeUInt32BE(ms * 0.6, 16) }
  return box('mvhd', b)
}
const FTYP = box('ftyp', Buffer.from('isom0000isommp42'))
/** A video file of this length; `last`: the header after the picture, as phones write it */
const mp4 = (ms: number, { last = false, v1 = false, long = false } = {}) => {
  const moov = box('moov', mvhd(ms, v1)), mdat = box('mdat', Buffer.alloc(5000), long)
  return Buffer.concat(last ? [FTYP, mdat, moov] : [FTYP, moov, mdat])
}
const of = (f: Buffer) => measure(async (a, b) => f.subarray(a, b + 1), f.length)

test('an MP4 or MOV: its length, with the header first or last, and for very long or large files', async () => {
  for (const o of [{}, { last: true }, { v1: true }, { last: true, long: true }]) assert.deepEqual(await of(mp4(30 * MIN, o)), { kind: 'video', ms: 30 * MIN })
  assert.deepEqual(await of(Buffer.concat([box('wide', Buffer.alloc(0)), mp4(MIN).subarray(FTYP.length)])), { kind: 'video', ms: MIN })
})

test('a renamed ZIP, PDF or photo is named; another kind of video is left to the worker', async () => {
  const pad = Buffer.alloc(100)
  assert.equal((await of(Buffer.concat([Buffer.from('PK\x03\x04'), pad]))).kind, 'other')
  assert.equal((await of(Buffer.concat([Buffer.from('%PDF-1.7'), pad]))).kind, 'other')
  assert.equal((await of(Buffer.concat([box('ftyp', Buffer.from('heic0000')), pad]))).kind, 'other')
  assert.equal((await of(Buffer.alloc(3))).kind, 'other')
  for (const f of [Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('RIFF0000AVI '), Buffer.from('ID3\x04')]) assert.equal((await of(Buffer.concat([f, pad]))).kind, 'unknown')
})

test('a video written in pieces: its header may hold the first piece’s length, so the worker finds the real one', async () => {
  const moov = box('moov', Buffer.concat([mvhd(8_000), box('trak', Buffer.alloc(300)), box('mvex', Buffer.alloc(40))]))
  assert.deepEqual(await of(Buffer.concat([FTYP, moov, box('mdat', Buffer.alloc(5000))])), { kind: 'unknown' })
})

test('a broken or unfinished file never hangs or throws', async () => {
  assert.equal((await of(Buffer.concat([FTYP, Buffer.alloc(64)]))).kind, 'unknown')
  assert.equal((await of(mp4(MIN, { last: true }).subarray(0, 3000))).kind, 'unknown')
  assert.equal((await of(mp4(0))).kind, 'unknown')
  let reads = 0
  const many = Buffer.concat([FTYP, ...Array.from({ length: 5000 }, () => box('free', Buffer.alloc(0)))])
  assert.equal((await measure(async (a, b) => { reads++; return many.subarray(a, b + 1) }, many.length)).kind, 'unknown')
  assert.ok(reads < 250)
})

test('the length said stands only when it is about the real one', () => {
  const m = { kind: 'video', ms: 600_400 } as const
  assert.equal(trueLength(m, 600_000), 600_000)
  assert.equal(trueLength(m, 1_000), 600_400)
  assert.equal(trueLength(m, null), 600_400)
  assert.equal(trueLength({ kind: 'unknown' }, 1_000), null)
})

let sql: typeof import('@/lib/db').default
const users: string[] = []
before(async () => { if (LOCAL) sql = (await import('@/lib/db')).default })
after(async () => { if (LOCAL) { await sql`DELETE FROM users WHERE id = ANY(${users})`; await sql.end({ timeout: 2 }) } })
/** An account, and storage holding this one file */
async function upload(file: Buffer, amount: number) {
  const credits = await import('./credits')
  await credits.ensureCreditsSchema()
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${`measure-${crypto.randomUUID()}@example.test`}, 'starter') RETURNING id`
  users.push(u.id)
  await credits.grant(u.id, { kind: 'plan', amount, expiresAt: new Date(Date.now() + 9e8), sourceRef: `m:${u.id}` })
  const { r2 } = await import('@/lib/r2')
  const deleted: string[] = []
  r2.send = (async (c: { constructor: { name: string }; input: { Key: string; Range?: string } }) => {
    if (c.constructor.name === 'DeleteObjectCommand') { deleted.push(c.input.Key); return {} }
    const at = /(\d+)-(\d+)/.exec(c.input.Range ?? '')
    return at ? { Body: { transformToByteArray: async () => file.subarray(Number(at[1]), Number(at[2]) + 1) } } : { ContentLength: file.length }
  }) as never
  const { completeUpload } = await import('./ingest')
  const key = `raw/${u.id}/v.mp4`
  return { u: u.id, key, deleted, finish: (ms?: number) => completeUpload(u.id, key, ms), left: async () => (await credits.balance(u.id)).balance }
}

test('a 30-minute video sent as 1 second is charged as 30 minutes', db, async () => {
  const { readingCredits } = await import('@/lib/credits')
  const t = await upload(mp4(30 * MIN, { last: true }), 500)
  const { video_id } = await t.finish(1000)
  const [v] = await sql`SELECT duration_ms FROM videos WHERE id = ${video_id}`
  assert.equal(Number(v.duration_ms), 30 * MIN)
  assert.ok(readingCredits(30 * MIN) > readingCredits(1000))
  assert.equal(await t.left(), 500 - readingCredits(30 * MIN))
})

test('without the credits for its real length it is refused, charged nothing, and its file goes', db, async () => {
  const { readingCredits } = await import('@/lib/credits')
  const t = await upload(mp4(30 * MIN), readingCredits(1000))
  await assert.rejects(t.finish(1000), (e: { status?: number }) => e.status === 402)
  assert.equal(await t.left(), readingCredits(1000))
  assert.deepEqual(t.deleted, [t.key])
  assert.equal((await sql`SELECT id FROM videos WHERE user_id = ${t.u}`).length, 0)
})

test('a renamed ZIP is refused with a plain reason before anything is charged', db, async () => {
  const t = await upload(Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(500)]), 500)
  await assert.rejects(t.finish(MIN), (e: Error & { status?: number }) => e.status === 415 && /isn't a video.*ZIP/.test(e.message))
  assert.equal(await t.left(), 500)
  assert.deepEqual(t.deleted, [t.key])
})

test('a length we cannot read here is not believed: the worker finds it, and the limit is on the video', db, async () => {
  const t = await upload(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(500)]), 500)
  const { video_id } = await t.finish(1000)
  const [v] = await sql`SELECT status, duration_ms, reading_limit_ms FROM videos WHERE id = ${video_id}`
  assert.equal(v.duration_ms, null)
  // (not open yet: with no length Make my clips would offer one clip)
  assert.equal(v.status, 'uploaded')
  assert.ok(Number(v.reading_limit_ms) > 0)
})

test('the same WebM again after its video was deleted costs nothing, as the site said', db, async () => {
  const t = await upload(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(500)]), 500)
  const { payFoundReadings, readingPrice } = await import('./readingUsage')
  const { video_id } = await t.finish(10 * MIN)
  await sql`UPDATE videos SET status = 'ready', duration_ms = ${10 * MIN} WHERE id = ${video_id}`   // (the worker)
  await payFoundReadings(t.u)
  const paid = await t.left()
  assert.ok(paid < 500)
  await sql`DELETE FROM videos WHERE id = ${video_id}`
  assert.equal(await readingPrice(t.u, 10 * MIN, 504).then(p => p.on && p.credits), 0)
  const again = await t.finish(10 * MIN)
  await sql`UPDATE videos SET status = 'ready', duration_ms = ${10 * MIN} WHERE id = ${again.video_id}`
  await payFoundReadings(t.u)
  assert.equal(await t.left(), paid)
})

test('a file whose sound came first, and that we cannot measure, loses the length only said', db, async () => {
  const { finishEarlyRow } = await import('./soundFirst')
  const t = await upload(mp4(MIN), 500)
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, status, duration_ms) VALUES (${t.u}, 'upload', 'uploaded', 1000) RETURNING id`
  const now = async () => (await sql`SELECT duration_ms FROM videos WHERE id = ${v.id}`)[0].duration_ms
  await finishEarlyRow(v.id, { status: 'ready', durationMs: null, title: null, size: 9 })
  assert.equal(Number(await now()), 1000)
  await finishEarlyRow(v.id, { status: 'uploaded', durationMs: null, title: null, size: 9 })
  assert.equal(await now(), null)
})
