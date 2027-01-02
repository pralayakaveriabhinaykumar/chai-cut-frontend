import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, statSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONTRACT, AppError } from './contract'

// The phone app's API contract (contract.ts). Runs with the website's other tests; fails the website's checks when a
// change would break the app.
const ROOT = join(process.cwd(), 'src/app/api/app/v1')

/** Every route folder under /api/app/v1 (a folder with a route.ts), as "health", "videos/[videoId]" … */
function routes(dir = ROOT, base = ''): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (!statSync(p).isDirectory()) continue
    const here = base ? `${base}/${name}` : name
    if (existsSync(join(p, 'route.ts'))) out.push(here)
    out.push(...routes(p, here))
  }
  return out
}

test('every app route has its answer in the contract, and every contract entry has a route', () => {
  const found = routes().sort()
  const listed = Object.keys(CONTRACT).sort()
  assert.deepEqual(found, listed, 'add the route to CONTRACT in src/modules/appApi/contract.ts (or remove the stale entry)')
})

test('every method a route exports is in the contract', () => {
  for (const r of routes()) {
    const src = readFileSync(join(ROOT, r, 'route.ts'), 'utf8')
    const methods = [...src.matchAll(/export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g)].map(m => m[1]).sort()
    assert.deepEqual(methods, Object.keys(CONTRACT[r as keyof typeof CONTRACT]).sort(), `${r}: methods and contract differ`)
  }
})

test('health answers in its contract shape', async () => {
  const { GET } = await import('@/app/api/app/v1/health/route')
  const res = await GET()
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.doesNotThrow(() => CONTRACT.health.GET.parse(body))
  assert.match(body.minAppVersion, /^\d+\.\d+\.\d+$/)
})

test('the error shape is { error, code? }', () => {
  assert.doesNotThrow(() => AppError.parse({ error: 'Please sign in again', code: 'signed_out' }))
  assert.throws(() => AppError.parse({ message: 'x' }))
})

test('a contract only grows: dropping a field from an answer fails the schema', () => {
  assert.throws(() => CONTRACT.health.GET.parse({ ok: true, api: 'app-v1', time: 'x' }))
})
