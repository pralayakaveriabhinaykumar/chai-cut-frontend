// docs/cloudflare-015.md caches public pages only, and all of them (spec 015 T070).
// Run: npx tsx --test src/lib/cloudflareDoc.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PUBLIC_PATHS, SIGNED_IN_AREAS, AUTH_PAGES } from './publicPaths'

const doc = readFileSync(join(process.cwd(), 'docs/cloudflare-015.md'), 'utf8')
const cached = (() => {
  const m = doc.match(/http\.request\.uri\.path in \{([^}]*)\}/)
  assert.ok(m, 'the public pages rule is in the doc')
  return [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1])
})()

test('the cached pages are exactly the public pages', () => {
  assert.deepEqual([...cached].sort(), [...PUBLIC_PATHS].sort())
})

test('no signed-in area, sign-in page or API address is ever in the cache rule', () => {
  for (const p of cached) {
    for (const area of [...SIGNED_IN_AREAS, ...AUTH_PAGES, '/api']) {
      assert.ok(!(p === area || p.startsWith(`${area}/`)), `${p} is under ${area}`)
    }
  }
})

test('the bypass rule covers the API and a signed-in browser\'s cookie', () => {
  assert.match(doc, /starts_with\(http\.request\.uri\.path, "\/api\/"\)\)\s*\n\s*or \(http\.cookie contains "authjs\.session-token"\)/)
})
