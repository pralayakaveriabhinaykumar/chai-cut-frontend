import test from 'node:test'
import assert from 'node:assert/strict'

// The library from the database's table and from the code's list. Nothing real is reached: the database and
// the storage are stand-ins.
Object.assign(process.env, { R2_ENDPOINT: 'https://account.r2.example.com', R2_ACCESS_KEY_ID: 'key', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET: 'test-bucket' })

type Answer = () => Promise<unknown[]>
let answer: Answer = async () => []
let asked = 0
;(global as unknown as { _sql: unknown })._sql = Object.assign(() => { asked++; return answer() }, {})

const row = (id: string, more = {}) => ({ id, name: `Name ${id}`, kind: 'sfx', group: 'impact', seconds: 1.2, words: 'boom', wave: Array(36).fill(50), file: `sounds/${id}.mp3`, ...more })
const fails = (code: string): Answer => async () => { throw Object.assign(new Error(code), { code }) }

const load = async () => ({ ...(await import('./soundLibrary')), ...(await import('@/lib/r2')), ...(await import('@/modules/editor/soundList')) })
/** Past the time a list is kept */
let shift = 0
const realNow = Date.now
Date.now = () => realNow() + shift
const later = () => { shift += 61_000 }

async function sent(run: () => Promise<unknown>) {
  const { r2 } = await load()
  const out: { name: string; input: Record<string, unknown> }[] = []
  const was = r2.send
  r2.send = (async (c: { constructor: { name: string }; input: Record<string, unknown> }) => { out.push({ name: c.constructor.name, input: c.input }); return {} }) as never
  try { await run() } finally { r2.send = was }
  return out
}
const is404 = (e: unknown) => (e as { status?: number }).status === 404

test('with the table: its list, stored files played by a signed link, added by a copy inside storage', async () => {
  const { listSounds, soundPlayUrl, importSound } = await load()
  later(); answer = async () => [row('fs-1'), row('fs-2')]
  const list = await listSounds()
  assert.deepEqual(list.map(s => s.id), ['fs-1', 'fs-2'])
  assert.ok(!('file' in list[0]), 'where a file is stays on the server')
  const url = new URL(await soundPlayUrl('fs-1'))
  assert.match(url.href, /test-bucket/); assert.ok(url.pathname.endsWith('/sounds/fs-1.mp3')); assert.ok(url.searchParams.get('X-Amz-Signature'))
  const calls = await sent(() => importSound('user1', 'fs-1'))
  assert.deepEqual(calls.map(c => c.name), ['CopyObjectCommand'])
  assert.equal(calls[0].input.CopySource, 'test-bucket/sounds/fs-1.mp3')
  assert.match(String(calls[0].input.Key), /^audio\/user1\/[0-9a-f-]{36}--.+\.mp3$/)
  await assert.rejects(soundPlayUrl('fs-999'), is404)
  await assert.rejects(importSound('user1', '../../.env'), is404)
})

test('the list is kept for a minute, then a sound switched off is gone', async () => {
  const { listSounds, soundPlayUrl } = await load()
  later(); answer = async () => [row('fs-1'), row('fs-2')]
  const before = asked
  await listSounds(); await listSounds()
  assert.equal(asked, before + 1)
  later(); answer = async () => [row('fs-1')]
  await assert.rejects(soundPlayUrl('fs-2'), is404)
})

test('the database not answering: the last list read stays', async () => {
  const { listSounds } = await load()
  later(); answer = async () => [row('fs-1')]
  await listSounds()
  later(); answer = fails('XX000')
  assert.deepEqual((await listSounds()).map(s => s.id), ['fs-1'])
})

test('without the table, or with an empty one: the list and the files in the code', async () => {
  const { listSounds, soundPlayUrl, importSound, CODE_SOUNDS } = await load()
  for (const a of [fails('42P01'), (async () => []) as Answer]) {
    later(); answer = a
    assert.deepEqual(await listSounds(), CODE_SOUNDS)
    const { id } = CODE_SOUNDS[0]
    assert.equal(await soundPlayUrl(id), `/sounds/${id}.mp3`)
    const calls = await sent(() => importSound('user1', id))
    assert.deepEqual(calls.map(c => c.name), ['PutObjectCommand'])
    assert.ok((calls[0].input.Body as Buffer).length > 1000)
    await assert.rejects(soundPlayUrl('fs-999'), is404)
    await assert.rejects(importSound('user1', '../../.env'), is404)
  }
})

test('the same sound has the same file in the user\'s audio, from storage or from the code', async () => {
  const { importSound, CODE_SOUNDS } = await load()
  const s = CODE_SOUNDS[0]
  later(); answer = fails('42P01')
  const [a] = await sent(() => importSound('user1', s.id))
  later(); answer = async () => [row(s.id, { name: s.name })]
  const [b] = await sent(() => importSound('user1', s.id))
  assert.equal(a.input.Key, b.input.Key)
})
