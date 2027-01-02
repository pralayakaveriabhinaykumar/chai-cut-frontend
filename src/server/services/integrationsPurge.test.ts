import { test } from 'node:test'
import assert from 'node:assert/strict'

// Deleting an account reaches the integrations site (its YouTube and Instagram data) before anything here goes. Local throwaway database only
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local DATABASE_URL' }

test('the integrations site is told; when it does not answer, nothing is deleted here', opts, async () => {
  const sql = (await import('@/lib/db')).default, { purgeAccount } = await import('./account'), { r2 } = await import('@/lib/r2')
  const send = r2.send, was = globalThis.fetch, asked: string[] = [], email = 'Integrations-Purge@example.test'
  let status = 500
  r2.send = (async () => ({})) as never
  globalThis.fetch = (async (url: string, init: RequestInit) => { asked.push(`${url} ${init.body}`); return new Response('{}', { status }) }) as never
  Object.assign(process.env, { ACCOUNT_DELETE_KEY: 'k', INTEGRATIONS_URL: 'https://x.test' })
  try {
    const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, name, "emailVerified") VALUES (${email}, 'free', 'Test', now()) RETURNING id`
    const there = async () => (await sql`SELECT 1 FROM users WHERE id = ${u.id}`).length === 1
    await assert.rejects(purgeAccount(u.id), { status: 503, expose: true }); assert.deepEqual([asked.length, await there()], [3, true])
    status = 200; asked.length = 0; await purgeAccount(u.id)
    assert.deepEqual(asked, [`https://x.test/api/internal/accounts/delete ${JSON.stringify({ email })}`]); assert.equal(await there(), false)
  } finally { r2.send = send; globalThis.fetch = was; delete process.env.ACCOUNT_DELETE_KEY; delete process.env.INTEGRATIONS_URL; await sql.end({ timeout: 2 }) }
})
