import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deleteIntegrationsAccount } from './integrationsAccount'

const env = { ACCOUNT_DELETE_KEY: 'k', INTEGRATIONS_URL: 'https://x.test/' }
const run = (answers: Array<number | 'down'>, e: Record<string, string | undefined> = env) => {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const a = answers[calls.length - 1]
    if (a === 'down') throw new TypeError('fetch failed')
    return new Response('{}', { status: a })
  }) as unknown as typeof fetch
  return { calls, done: deleteIntegrationsAccount('a@b.c', { env: e, fetchImpl, waitMs: 0 }) }
}

test('asks the integrations site once, with the key and the email', async () => {
  const { calls, done } = run([200]); await done
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://x.test/api/internal/accounts/delete')
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, 'Bearer k')
  assert.deepEqual(JSON.parse(calls[0].init.body as string), { email: 'a@b.c' })
})
test('tries again after a failure, and stops the deletion when it never answers', async () => {
  const ok = run(['down', 502, 200]); await ok.done; assert.equal(ok.calls.length, 3)
  const bad = run([500, 'down', 401])
  await assert.rejects(bad.done, (e: Error & { status?: number }) => e.status === 503 && /try again/.test(e.message))
})
test('not set up: nothing is called', async () => {
  const { calls, done } = run([], {}); await done; assert.equal(calls.length, 0)
})
