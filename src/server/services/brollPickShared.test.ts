// B-roll v2 task 9.5: what both repos' brollPick share is one file, the same in both (the worker has
// src/lib/brollPickShared.ts). A change in one fails here until it is copied to the other and the
// fingerprint in brollPickShared.json is set in both.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const text = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
const shared = () => text(join(here, 'brollPickShared.ts'))
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

test('9.5: the shared part imports nothing and reads no settings â€” the same bytes work in both repos', () => {
  assert.doesNotMatch(shared(), /^\s*import\s/m)
  assert.doesNotMatch(shared(), /\bprocess\./)
  assert.doesNotMatch(shared(), /\brequire\(/)
})

test('9.5: the shared part is the one both repos hold (its fingerprint, and the website\'s own copy when it is here)', () => {
  const want = (JSON.parse(text(join(here, 'brollPickShared.json'))) as { sha256: string }).sha256
  assert.equal(sha(shared()), want, 'brollPickShared.ts changed: copy it to the worker (src/lib/) and set sha256 in both brollPickShared.json')
  const other = [process.env.BROLL_PICK_OTHER, join(here, '../../../../agb-b/src/lib/brollPickShared.ts'), join(here, '../../../../shortcut-b/src/lib/brollPickShared.ts')]
    .filter((p): p is string => !!p && existsSync(p))
  for (const p of other) assert.equal(text(p), shared(), `${p} differs from this repo's copy`)
})

test('9.5: brollPick gives every name it gave before the split', async () => {
  const m = await import('./brollPick')
  for (const n of ['BROLL_LEVEL_DEFAULT', 'CANDIDATES', 'COMMONS_HEADERS', 'PHOTO_CANDIDATES', 'brollLevel', 'brollLevelPlan', 'brollPhotosOn', 'chooseAndVerify', 'chooseBroll', 'commonsPhoto', 'commonsPhotoById', 'fitsMoment', 'freeLicence', 'gradeBroll', 'looksAlike', 'photoKey', 'pickBrollMoments', 'probeWikimedia', 'reportPhotoUse', 'searchCandidates', 'searchCommonsPhotos', 'searchUnsplashPhotos', 'selectBroll', 'unsplashPhoto', 'unsplashPhotoById', 'verifyVideo', 'verticalView']) assert.ok(n in m, n)
})
