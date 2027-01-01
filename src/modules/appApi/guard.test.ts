import test from 'node:test'
import assert from 'node:assert/strict'

test('one phone: 180 calls a minute, then 429 before the database is asked', async () => {
  process.env.AUTH_SECRET ??= 'local-test-only-0123456789abcdef'
  process.env.DATABASE_URL = 'postgresql://nobody@127.0.0.1:1/none'   // (nothing answers there)
  const { limits } = await import('@/server/limits')
  const { signAccess } = await import('./tokens')
  const { requireAppUser } = await import('./guard')
  const { token } = await signAccess({ userId: 'u-many', sid: 'phone-1' })
  const req = { headers: new Headers({ authorization: `Bearer ${token}` }) }
  assert.equal(await limits.allow('app', 'phone-1', { max: 180, windowMs: 60_000 }, 180), true)
  await assert.rejects(requireAppUser(req), (e: { status?: number; code?: string }) => e.status === 429 && e.code === 'too_many')
})
