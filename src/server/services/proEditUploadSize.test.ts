// The reference reel and the creator's own clip: what is stored is what was asked for, and never over 300 MB.
// Run: npx tsx --test src/server/services/proEditUploadSize.test.ts
import { test, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.PRO_EDIT_USERS = 'all'; process.env.PRO_EDIT = 'on'
Object.assign(process.env, { R2_ENDPOINT: 'http://127.0.0.1:1', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x' })
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'   // (never connected to)
let chat: typeof import('./proEditChat'), store: typeof import('./directUploadsR2').r2UploadStore
const U = '00000000-0000-4000-8000-000000000001', MAX = 300 * 1024 * 1024
let there: { size: number; type: string } | null = null, removed: string[] = []
before(async () => {
  chat = await import('./proEditChat'); store = (await import('./directUploadsR2')).r2UploadStore
  store.head = async () => there; store.remove = async k => { removed.push(k) }
  // (the old way of asking, before the store)
  ;(await import('@/lib/r2')).r2.send = (async () => { if (!there) throw new Error('404'); return { ContentLength: there.size } }) as never
})
afterEach(() => { there = null; removed = [] })

test('the upload link is for this size and type only', async () => {
  for (const up of [chat.referenceUpload, chat.clipUpload]) {
    const { url } = await up(U, 'a.mov', 'video/quicktime', 12345), q = new URL(url).searchParams
    assert.deepEqual(q.get('X-Amz-SignedHeaders')!.split(';').sort(), ['content-length', 'content-type', 'host'])
    assert.notEqual(new URL((await up(U, 'a.mov', 'video/quicktime', 99999)).url).searchParams.get('X-Amz-Signature'), q.get('X-Amz-Signature'))
    for (const size of [0, -1, NaN, 1.5, MAX + 1]) await assert.rejects(up(U, 'a.mp4', 'video/mp4', size), (e: { status?: number }) => e.status === 400, String(size))
  }
})

test('a reference that is too big all the same is refused and thrown away; a good one is taken', async () => {
  const key = `pro_edit_refs/${U}/a.mp4`
  there = { size: MAX + 1, type: 'video/mp4' }
  await assert.rejects(chat.checkedReference(U, { key }), (e: { status?: number; message: string }) => e.status === 413 && /300 MB/.test(e.message))
  assert.deepEqual(removed, [key]); removed = []
  there = { size: MAX, type: 'video/mp4' }
  assert.equal((await chat.checkedReference(U, { key }))!.key, key)
  there = null
  await assert.rejects(chat.checkedReference(U, { key }), (e: { status?: number }) => e.status === 409)
  await assert.rejects(chat.checkedReference(U, { key: 'pro_edit_refs/someone-else/a.mp4' }), (e: { status?: number }) => e.status === 404)
  assert.deepEqual(removed, [])
})

test('so is a clip of theirs for a shot', async () => {
  const key = `pro_edit_clips/${U}/a.mp4`
  there = { size: MAX * 20, type: 'video/mp4' }
  await assert.rejects(chat.sendManual(U, U, U, { broll: [{ n: 1, off: false, own_key: key }] }), (e: { status?: number }) => e.status === 413)
  assert.deepEqual(removed, [key])
})
