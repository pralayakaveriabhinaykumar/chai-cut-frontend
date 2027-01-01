import test from 'node:test'
import assert from 'node:assert/strict'

const OLD = 'old-secret-0123456789abcdef', NEW = 'new-secret-0123456789abcdef'

test('the secret is changed: the phone and the website stay signed in until the old one is taken away', async () => {
  const { encode } = await import('next-auth/jwt')
  const { NextRequest } = await import('next/server')
  const { signAccess, verifyAccess } = await import('@/modules/appApi/tokens')
  const { emailCode } = await import('@/server/services/deletedAccounts')
  const { sessionId } = await import('./sessionId')
  const name = 'authjs.session-token'
  const browser = async () => sessionId(new NextRequest('http://x/', { headers: { cookie: `${name}=${cookie}` } })).catch(() => undefined)

  process.env.AUTH_SECRET = OLD
  const { token } = await signAccess({ userId: 'u', sid: 'phone' })
  const cookie = await encode({ token: { sid: 'laptop' }, secret: OLD, salt: name })
  const note = emailCode('a@b.test')

  Object.assign(process.env, { AUTH_SECRET: NEW, AUTH_SECRET_OLD: OLD, NOTES_SECRET: OLD })
  assert.deepEqual(await verifyAccess(token), { userId: 'u', sid: 'phone' })
  assert.equal(await browser(), 'laptop')
  assert.equal(emailCode('a@b.test'), note)
  const fresh = (await signAccess({ userId: 'u', sid: 'phone' })).token

  delete process.env.AUTH_SECRET_OLD
  await assert.rejects(verifyAccess(token))
  assert.equal(await browser(), undefined)
  assert.deepEqual(await verifyAccess(fresh), { userId: 'u', sid: 'phone' })
})
