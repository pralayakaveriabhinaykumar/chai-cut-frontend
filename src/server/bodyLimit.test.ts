// How big a request may be: the whole site's limit (next.config.ts) is above every upload a route takes, and each route
// that reads a file stops at its own. Run: npx tsx --test src/server/bodyLimit.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import nextConfig from '../../next.config'
import { DIRECT_LIMITS } from './services/directUploads'
import { MAX_MUSIC_BYTES } from './services/music'
import { MAX_RESULT_BYTES } from '@/modules/device/validate'

const MB = 1024 * 1024
const SITE = (nextConfig.experimental as { middlewareClientMaxBodySize?: number }).middlewareClientMaxBodySize ?? 0
const ROOT = join(__dirname, '..')
const files = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : [p] })
const routes = files(join(ROOT, 'app/api')).filter(p => p.endsWith('route.ts')).map(p => ({ p: p.slice(ROOT.length), src: readFileSync(p, 'utf8') }))

test('the site keeps a copy of at most 32 MB of a request before anyone is asked to sign in', () => {
  assert.ok(SITE <= 32 * MB, `${SITE / MB} MB`)
  assert.equal(nextConfig.experimental?.serverActions, undefined, 'no server actions in the site: nothing to raise their own 1 MB for')
})

test('every upload a route takes fits under it, with its form around it', () => {
  // (the routes' own numbers, read from them: a new, bigger one fails here)
  const own = routes.flatMap(r => [...r.src.matchAll(/(?:formUnder|bytesUnder)\(req, (\d+) \* 1024 \* 1024/g)].map(m => Number(m[1]) * MB))
  assert.ok(own.length >= 6, String(own.length))
  for (const n of [...own, ...Object.values(DIRECT_LIMITS), MAX_MUSIC_BYTES, MAX_RESULT_BYTES]) assert.ok(n + MB <= SITE, `${n / MB} MB`)
})

test('a 15-minute clip’s reading fits even unzipped (an old browser), and many times over zipped (the worker)', () => {
  const cast = JSON.parse(readFileSync(join(ROOT, 'server/subedit/__tests__/scene-cast.json'), 'utf8')) as { startMs: number; endMs: number }
  const grow = 15 * 60_000 / (cast.endMs - cast.startMs), text = JSON.stringify(cast)
  assert.ok(text.length * grow * 5 < SITE, 'five times the people of the recorded scene')
  assert.ok(gzipSync(text).length * grow * 20 < SITE)
})

test('no route reads a whole form or file without counting it', () => {
  const loose = routes.filter(r => /req\.formData\(\)/.test(r.src)).map(r => r.p)
  assert.deepEqual(loose, [], 'use formUnder (server/formUnder.ts)')
  // (readings: JSON, unzipped only up to MAX_READING_BYTES; behind a sign-in or the worker's key)
  const raw = routes.filter(r => /req\.arrayBuffer\(\)/.test(r.src)).map(r => r.p).sort()
  assert.deepEqual(raw, ['/app/api/device-readings/[id]/route.ts', '/app/api/internal/subedit/plan/route.ts'])
})

test('the local test page’s 500 MB videos do not pass through the limit (Next would cut them short without a word)', () => {
  const m = readFileSync(join(ROOT, 'middleware.ts'), 'utf8').match(/matcher: \['(.+)'\]/)![1].replace(/\\\\/g, '\\')
  const re = new RegExp(`^${m}$`)
  assert.equal(re.test('/api/dev/ready-templates/j1/file'), false)
  for (const p of ['/api/clips', '/ready-templates', '/dashboard', '/api/dev/razorpay/pay']) assert.equal(re.test(p), true, p)
})
