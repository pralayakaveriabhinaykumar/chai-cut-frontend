// The visitor's address behind Cloudflare (spec 015 T070). Run: npx tsx --test src/lib/cloudflareIp.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isCloudflareIp, visitorIp } from './cloudflareIp'
import { clientIp } from '@/modules/auth/limits'

const h = (o: Record<string, string>) => new Headers(o)

test('Cloudflare\'s own addresses are recognised (v4 and v6), others are not', () => {
  assert.equal(isCloudflareIp('172.68.10.1'), true)
  assert.equal(isCloudflareIp('104.16.0.1'), true)
  assert.equal(isCloudflareIp('162.159.255.255'), true)
  assert.equal(isCloudflareIp('2400:cb00:2049:1::a29f:1804'), true)
  assert.equal(isCloudflareIp('2a06:98c7::1'), true)
  assert.equal(isCloudflareIp('49.36.10.20'), false)        // a Jio phone
  assert.equal(isCloudflareIp('2405:201:abcd::1'), false)
  assert.equal(isCloudflareIp('not an ip'), false)
  assert.equal(isCloudflareIp(''), false)
})

test('switch unset: exactly today\'s address (X-Real-IP, then X-Forwarded-For), CF-Connecting-IP ignored', () => {
  const headers = h({ 'x-real-ip': '172.68.10.1', 'cf-connecting-ip': '49.36.10.20', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' })
  assert.equal(visitorIp(headers, undefined), '172.68.10.1')
  assert.equal(visitorIp(h({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }), undefined), '1.1.1.1')
  assert.equal(visitorIp(h({}), undefined), 'unknown')
  assert.equal(visitorIp(null, undefined), 'unknown')
  // and the sign-in limits' own helper is unchanged with the switch unset
  const before = process.env.BEHIND_CLOUDFLARE
  delete process.env.BEHIND_CLOUDFLARE
  try { assert.equal(clientIp(headers), '172.68.10.1') } finally { if (before !== undefined) process.env.BEHIND_CLOUDFLARE = before }
})

test('BEHIND_CLOUDFLARE=on: the visitor\'s address from CF-Connecting-IP, but only when the request really came from Cloudflare', () => {
  assert.equal(visitorIp(h({ 'x-real-ip': '172.68.10.1', 'cf-connecting-ip': '49.36.10.20' }), 'on'), '49.36.10.20')
  // straight to Railway, with a made-up header: not believed
  assert.equal(visitorIp(h({ 'x-real-ip': '5.6.7.8', 'cf-connecting-ip': '49.36.10.20' }), 'on'), '5.6.7.8')
  // from Cloudflare but no header (should not happen): Cloudflare's address, as today
  assert.equal(visitorIp(h({ 'x-real-ip': '172.68.10.1' }), 'on'), '172.68.10.1')
  // garbage in the header: not used
  assert.equal(visitorIp(h({ 'x-real-ip': '172.68.10.1', 'cf-connecting-ip': 'x'.repeat(200) }), 'on'), '172.68.10.1')
})

test('the sign-in limits follow the switch', () => {
  const before = process.env.BEHIND_CLOUDFLARE
  process.env.BEHIND_CLOUDFLARE = 'on'
  try {
    assert.equal(clientIp(h({ 'x-real-ip': '172.68.10.1', 'cf-connecting-ip': '49.36.10.20' })), '49.36.10.20')
  } finally {
    if (before === undefined) delete process.env.BEHIND_CLOUDFLARE
    else process.env.BEHIND_CLOUDFLARE = before
  }
})
