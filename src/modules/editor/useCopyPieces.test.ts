import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { copyModeInBrowser, copyPiecesActive } from './useCopyPieces'

const saved = process.env.NEXT_PUBLIC_COPY_MODE
afterEach(() => { if (saved === undefined) delete process.env.NEXT_PUBLIC_COPY_MODE; else process.env.NEXT_PUBLIC_COPY_MODE = saved })

test('switch unset (or full): the editor hook stays off — no request, no listener, the player as today', () => {
  for (const v of [undefined, '', 'full', 'Range']) {
    if (v === undefined) delete process.env.NEXT_PUBLIC_COPY_MODE; else process.env.NEXT_PUBLIC_COPY_MODE = v
    assert.equal(copyModeInBrowser(), 'full')
    assert.equal(copyPiecesActive(copyModeInBrowser(), 'vid', 600_000), false)
  }
})

test('switch range: on only with a video and its length', () => {
  process.env.NEXT_PUBLIC_COPY_MODE = 'range'
  assert.equal(copyPiecesActive(copyModeInBrowser(), 'vid', 600_000), true)
  assert.equal(copyPiecesActive(copyModeInBrowser(), null, 600_000), false)
  assert.equal(copyPiecesActive(copyModeInBrowser(), 'vid', 0), false)
})
