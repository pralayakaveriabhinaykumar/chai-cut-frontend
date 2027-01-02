// The Pro Edit test app's Google sign-in hands the sign-in over by a link another app on the phone could catch: shut unless switched on.
// Run: npx tsx --test src/app/api/auth/mobile/route.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

process.env.DATABASE_URL ??= 'postgres://nobody@127.0.0.1:1/none'   // (never connected to)
const ask = async (q = '') => (await import('./route')).GET(new NextRequest(`http://x.test/api/auth/mobile${q}`, { headers: { cookie: 'authjs.session-token=secret' } }))

test('not switched on, or switched to anything but on: not found, and nothing handed over', async () => {
  for (const v of [undefined, '', 'off', '1', 'true']) {
    if (v === undefined) delete process.env.PRO_EDIT_APP_GOOGLE; else process.env.PRO_EDIT_APP_GOOGLE = v
    for (const q of ['', '?start=google']) {
      const r = await ask(q)
      assert.deepEqual([r.status, r.headers.get('location')], [404, null], `${v} ${q}`)
      assert.doesNotMatch(await r.text(), /secret/)
    }
  }
})
