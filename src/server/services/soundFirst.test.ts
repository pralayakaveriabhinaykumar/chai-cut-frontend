import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  signSoundUpload, soundDone, soundKeyFor, soundSwitchOn, minuteLimiter, soundFirstPending, uploadJobNeeded,
  SOUND_MAX_BYTES, SOUND_URL_TTL_S, MAX_PENDING_EARLY, type SoundDeps, type SoundVideoRow,
} from './soundFirst'

// Spec 015 T013 (+ signing): POST /api/ingest/sound-sign and /api/ingest/sound-done, with the outside world
// faked (no database, no R2).   npx tsx --test src/server/services/soundFirst.test.ts

const U = '11111111-1111-1111-1111-111111111111'
const OTHER = '22222222-2222-2222-2222-222222222222'
const PATH = `raw/${U}/1766800000000-abcd1234.mp4`
const SOUND = `raw/${U}/1766800000000-abcd1234.sound.m4a`
const ON = 'sound:100'

function world(o: { spec?: string | null; head?: { size: number; type: string | null } | null; rows?: SoundVideoRow[]; active?: boolean; pending?: number; refuse?: string } = {}) {
  const log: string[] = []
  const rows = [...(o.rows ?? [])]
  const queued: unknown[] = []
  const signed: Array<{ key: string; bytes: number; type: string; ttl: number }> = []
  const removed: string[] = []
  let allow = true
  const deps: SoundDeps = {
    spec: o.spec === undefined ? ON : o.spec,
    allow: () => allow,
    async signPut(key, bytes, type, ttl) { signed.push({ key, bytes, type, ttl }); return `https://r2.example/${key}?sig` },
    async head(key) { log.push(`head ${key}`); return o.head === undefined ? { size: 1000, type: 'audio/mp4' } : o.head },
    async remove(key) { removed.push(key) },
    async checkBeforeUpload() { if (o.refuse) throw Object.assign(new Error(o.refuse), { status: 403 }) },
    db: {
      async videoByPath(u, p) { return rows.find(r => r.storage_path === p && u === U) ?? null },
      async videoById(u, id) { return u === U ? rows.find(r => r.id === id) ?? null : null },
      async pendingEarly() { return o.pending ?? 0 },
      async createEarly(_u, v) {
        if (rows.some(r => r.storage_path === v.storagePath)) return null
        const id = `00000000-0000-0000-0000-00000000000${rows.length + 1}`
        rows.push({ id, storage_path: v.storagePath, audio_key: v.audioKey, file_size: null })
        log.push(`create ${JSON.stringify(v)}`)
        return id
      },
      async setSound(id, key) { const r = rows.find(x => x.id === id); if (!r || r.audio_key) return false; r.audio_key = key; return true },
      async transcribeActive() { return o.active ?? false },
      async queueTranscribe(p) { queued.push(p) },
    },
  }
  return { deps, log, rows, queued, signed, removed, block: () => { allow = false } }
}
const rejects = async (p: Promise<unknown>, status: number) => {
  await assert.rejects(p, (e: { status?: number }) => { assert.equal(e.status, status); return true })
}

test('the sound key is the video key with its extension replaced by .sound.m4a (the contract)', () => {
  assert.equal(soundKeyFor(PATH), SOUND)
  assert.equal(soundKeyFor(`raw/${U}/a.b.MOV`), `raw/${U}/a.b.sound.m4a`)
})

test('the switch: unset, empty or 0 → off; sound:100 → on; a percentage buckets by the storage key', () => {
  assert.equal(soundSwitchOn(PATH, undefined), false)
  assert.equal(soundSwitchOn(PATH, ''), false)
  assert.equal(soundSwitchOn(PATH, 'sound:0,faces:100'), false)
  assert.equal(soundSwitchOn(PATH, 'sound:100'), true)
  const on = Array.from({ length: 400 }, (_, i) => soundSwitchOn(`raw/${U}/${i}.mp4`, 'sound:25')).filter(Boolean).length
  assert.ok(on > 50 && on < 150, `${on} of 400`)
})

test('sign: a 15-minute PUT link for audio/mp4 of exactly that size, for the user\'s own upload', async () => {
  const w = world()
  const r = await signSoundUpload(U, { storage_path: PATH, bytes: 4321 }, w.deps)
  assert.equal(r.key, SOUND)
  assert.deepEqual(r.headers, { 'Content-Type': 'audio/mp4' })
  assert.deepEqual(w.signed, [{ key: SOUND, bytes: 4321, type: 'audio/mp4', ttl: SOUND_URL_TTL_S }])
  assert.ok(SOUND_URL_TTL_S <= 15 * 60)
})
test('sign: refuses another user\'s upload, a path trick, a sound key, a missing or too big size, and when off', async () => {
  const w = world()
  await rejects(signSoundUpload(U, { storage_path: `raw/${OTHER}/x.mp4`, bytes: 10 }, w.deps), 403)
  await rejects(signSoundUpload(U, { storage_path: `raw/${U}/../${OTHER}/x.mp4`, bytes: 10 }, w.deps), 403)
  await rejects(signSoundUpload(U, { storage_path: SOUND, bytes: 10 }, w.deps), 403)
  await rejects(signSoundUpload(U, { storage_path: PATH }, w.deps), 400)
  await rejects(signSoundUpload(U, { storage_path: PATH, bytes: 1.5 }, w.deps), 400)
  await rejects(signSoundUpload(U, { storage_path: PATH, bytes: SOUND_MAX_BYTES + 1 }, w.deps), 413)
  await rejects(signSoundUpload(U, { storage_path: PATH, bytes: 10 }, world({ spec: '' }).deps), 409)
  await rejects(signSoundUpload(U, { storage_path: PATH, bytes: 10 }, world({ spec: null }).deps), 409)
  assert.equal(w.signed.length, 0)
})

test('done: a new upload → its row is made with audio_key, and transcribe is queued with audio_key', async () => {
  const w = world()
  const r = await soundDone(U, { storage_path: PATH, bytes: 1000, duration_ms: 61234.4, title: ' Talk ', device_probe: { version: 1, tasks: { sound: true } } }, w.deps)
  assert.equal(r.queued, true)
  assert.equal(w.rows.length, 1)
  assert.equal(w.rows[0].audio_key, SOUND)
  assert.equal(w.rows[0].file_size, null)
  assert.match(w.log.find(l => l.startsWith('create'))!, /"title":"Talk".*"durationMs":61234.*"probe":\{"version":1/)
  assert.deepEqual(w.queued, [{ video_id: r.video_id, storage_path: PATH, audio_key: SOUND, transcribe_full: false }])
})

test('done: only once — a second call is a no-op (nothing queued, nothing changed)', async () => {
  const w = world()
  const a = await soundDone(U, { storage_path: PATH, bytes: 1000 }, w.deps)
  const b = await soundDone(U, { storage_path: PATH, bytes: 1000 }, w.deps)
  assert.equal(b.video_id, a.video_id)
  assert.equal(b.already, true)
  assert.equal(w.queued.length, 1)
  assert.equal(w.rows.length, 1)
  // (by video id too)
  const c = await soundDone(U, { videoId: a.video_id, bytes: 1000 }, w.deps)
  assert.equal(c.already, true)
  assert.equal(w.queued.length, 1)
})

test('done: only the owner', async () => {
  const w = world({ rows: [{ id: '00000000-0000-0000-0000-0000000000aa', storage_path: PATH, audio_key: null, file_size: null }] })
  await rejects(soundDone(OTHER, { storage_path: PATH, bytes: 1000 }, w.deps), 403)
  await rejects(soundDone(OTHER, { videoId: '00000000-0000-0000-0000-0000000000aa', bytes: 1000 }, w.deps), 404)
  await rejects(soundDone(U, { videoId: 'nope', bytes: 1000 }, w.deps), 404)
  assert.equal(w.queued.length, 0)
})

test('done: the size limit and the file as it arrived (there, that size, audio/mp4)', async () => {
  await rejects(soundDone(U, { storage_path: PATH, bytes: SOUND_MAX_BYTES + 1 }, world().deps), 413)
  await rejects(soundDone(U, { storage_path: PATH, bytes: 1000 }, world({ head: null }).deps), 404)
  await rejects(soundDone(U, { storage_path: PATH, bytes: 999 }, world().deps), 400)
  const big = world({ head: { size: SOUND_MAX_BYTES + 5, type: 'audio/mp4' } })
  await rejects(soundDone(U, { storage_path: PATH, bytes: SOUND_MAX_BYTES }, big.deps), 413)
  assert.deepEqual(big.removed, [SOUND])
  const wrong = world({ head: { size: 1000, type: 'video/mp4' } })
  await rejects(soundDone(U, { storage_path: PATH, bytes: 1000 }, wrong.deps), 415)
  assert.deepEqual(wrong.removed, [SOUND])
  assert.equal(wrong.rows.length, 0)
})

test('done: the rate limit (the site\'s limiter pattern)', async () => {
  const w = world()
  w.block()
  await rejects(soundDone(U, { storage_path: PATH, bytes: 1000 }, w.deps), 429)
  await rejects(signSoundUpload(U, { storage_path: PATH, bytes: 1000 }, w.deps), 429)
  let t = 0
  const allow = minuteLimiter(3, () => t)
  assert.deepEqual([allow('a'), allow('a'), allow('a'), allow('a'), allow('b')], [true, true, true, false, true])
  t += 61_000
  assert.equal(allow('a'), true)
})

test('done: switch off → refused, nothing read or written', async () => {
  const w = world({ spec: '' })
  await rejects(soundDone(U, { storage_path: PATH, bytes: 1000 }, w.deps), 409)
  assert.deepEqual(w.log, [])
  assert.equal(w.queued.length, 0)
})

test('done: a transcribe already waiting or running for the video → not queued again', async () => {
  const row = { id: '00000000-0000-0000-0000-0000000000bb', storage_path: PATH, audio_key: null, file_size: null }
  const w = world({ rows: [row], active: true })
  const r = await soundDone(U, { storage_path: PATH, bytes: 1000 }, w.deps)
  assert.equal(r.queued, false)
  assert.equal(w.rows[0].audio_key, SOUND)
  assert.equal(w.queued.length, 0)
})

test('done: the sound arrives after the video was finished → audio_key set, nothing queued (its job is there)', async () => {
  const w = world({ rows: [{ id: '00000000-0000-0000-0000-0000000000cc', storage_path: PATH, audio_key: null, file_size: 123 }] })
  const r = await soundDone(U, { storage_path: PATH, bytes: 1000 }, w.deps)
  assert.deepEqual(r, { video_id: '00000000-0000-0000-0000-0000000000cc', queued: false })
  assert.equal(w.rows[0].audio_key, SOUND)
  assert.equal(w.queued.length, 0)
})

test('done: the plan\'s checks run before a row is made, and too many unfinished ones are refused', async () => {
  const refused = world({ refuse: 'You\'ve used the 3 uploads on your Trial.' })
  await rejects(soundDone(U, { storage_path: PATH, bytes: 1000 }, refused.deps), 403)
  assert.equal(refused.rows.length, 0)
  const many = world({ pending: MAX_PENDING_EARLY })
  await rejects(soundDone(U, { storage_path: PATH, bytes: 1000 }, many.deps), 429)
  assert.equal(many.rows.length, 0)
})

test('complete\'s side: a sound-first row not yet finished is "pending"; errors count as not (today\'s answer)', async () => {
  assert.equal(await soundFirstPending('v', { pending: async () => true, soundJobWaiting: async () => false }), true)
  assert.equal(await soundFirstPending('v', { pending: async () => false, soundJobWaiting: async () => false }), false)
  assert.equal(await soundFirstPending('v', { pending: async () => { throw new Error('column audio_key does not exist') }, soundJobWaiting: async () => false }), false)
})
test('complete\'s side: its own job only when the sound\'s job isn\'t still waiting (no second reading)', async () => {
  assert.equal(await uploadJobNeeded('v', { pending: async () => true, soundJobWaiting: async () => true }), false)
  assert.equal(await uploadJobNeeded('v', { pending: async () => true, soundJobWaiting: async () => false }), true)
  assert.equal(await uploadJobNeeded('v', { pending: async () => true, soundJobWaiting: async () => { throw new Error('x') } }), true)
})
