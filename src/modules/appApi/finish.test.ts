import { test, after } from 'node:test'
import assert from 'node:assert/strict'

// An upload's "finish" asked again after its answer got lost. Needs a LOCAL Postgres; storage is stood in for
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '')
after(async () => { if (LOCAL) await (await import('@/lib/db')).default.end({ timeout: 2 }) })

test('finish asked again after a lost answer: the same video, once; parts never joined: still refused', { skip: LOCAL ? false : 'needs a local database' }, async () => {
  const sql = (await import('@/lib/db')).default
  const { r2 } = await import('@/lib/r2')
  const { finishUpload } = await import('./uploads')
  const [{ id: user }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`finish-${crypto.randomUUID()}@x.test`}, 'creator', now()) RETURNING id`
  const files = new Set<string>(), joined = new Set<string>(), was = r2.send
  r2.send = (async (c: { constructor: { name: string }; input: { Key: string } }) => {
    const { Key } = c.input
    if (c.constructor.name === 'CompleteMultipartUploadCommand') {
      if (joined.has(Key) || Key.includes('gone')) throw Object.assign(new Error('The specified upload does not exist.'), { name: 'NoSuchUpload' })
      joined.add(Key); files.add(Key); return {}
    }
    if (c.constructor.name === 'HeadObjectCommand' && files.has(Key)) return { ContentLength: 1000 }
    throw new Error('not there')
  }) as never
  try {
    const b = (name: string) => ({ key: `raw/${user}/${name}.mp4`, uploadId: 'u', parts: [{ partNumber: 1, etag: 'e' }], durationMs: 60000 })
    const first = await finishUpload(user, b('1-a'))
    assert.equal(await finishUpload(user, b('1-a')), first)
    // (joined, and the server stopped before the video was made)
    joined.add(b('2-b').key); files.add(b('2-b').key)
    const second = await finishUpload(user, b('2-b'))
    assert.notEqual(second, first)
    assert.equal((await sql`SELECT 1 FROM videos WHERE user_id = ${user}`).length, 2)
    await assert.rejects(finishUpload(user, b('3-gone')), (e: unknown) => (e as { code?: string }).code === 'upload_incomplete')
  } finally {
    r2.send = was
    await sql`DELETE FROM users WHERE id = ${user}`
  }
})
