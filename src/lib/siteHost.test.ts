// Run: npx tsx --test src/lib/siteHost.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { ownAddress } from './siteHost'

const at = (host: string, path = '/login?next=%2Fupload', site: string | undefined = 'https://shortcutapp.in', method = 'GET', extra: Record<string, string> = {}) => {
  const u = new URL(path, 'https://x')
  return ownAddress({ method, headers: new Headers({ host, ...extra }) }, { pathname: u.pathname, search: u.search }, site)
}

test('www (or its lack) goes to the site’s own address, page and question kept', () => {
  assert.equal(at('www.shortcutapp.in'), 'https://shortcutapp.in/login?next=%2Fupload')
  assert.equal(at('WWW.shortcutapp.in', '/'), 'https://shortcutapp.in/')
  assert.equal(at('10.0.0.1:8080', '/', undefined, 'GET', { 'x-forwarded-host': 'www.shortcutapp.in' }), 'https://shortcutapp.in/')
  assert.equal(at('shortcutapp.in', '/pricing', 'https://www.shortcutapp.in'), 'https://www.shortcutapp.in/pricing')
})
test('its own address, other hosts, the API, and anything sent stay where they are', () => {
  for (const h of ['shortcutapp.in', 'web.up.railway.app', 'localhost:3000', 'www.evil.example', 'www.shortcutapp.in.evil.example', '']) assert.equal(at(h), null, h)
  assert.equal(at('www.shortcutapp.in', '/api/billing/webhook'), null)
  assert.equal(at('www.shortcutapp.in', '/login', 'https://shortcutapp.in', 'POST'), null)
  assert.equal(at('www.shortcutapp.in', '/', 'not an address'), null)
})
test('the site’s own check: signed out on www is sent on, signed in stays', async () => {
  process.env.AUTH_URL = 'https://shortcutapp.in'; process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
  const { authConfig } = await import('@/auth.config')
  // (next-auth has already put AUTH_URL's address in the request's own; only the header still says www)
  const ask = (auth: unknown) => authConfig.callbacks.authorized({ auth, request: new NextRequest('https://shortcutapp.in/login', { headers: { host: 'www.shortcutapp.in' } }) } as never) as Promise<Response | boolean>
  const r = await ask(null) as Response
  assert.deepEqual([r.status, r.headers.get('location')], [307, 'https://shortcutapp.in/login'])
  const me = await ask({ user: { id: 'u' } })
  assert.notEqual((me as Response).headers?.get('location'), 'https://shortcutapp.in/login')
})
