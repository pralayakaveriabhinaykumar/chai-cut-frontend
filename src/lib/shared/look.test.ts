import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import * as L from './look'

// (the engine's own rules are tested on the worker, src/lib/look.test.ts, with ffmpeg beside it: this is the same file, and stays it)
test('the engine here and on the worker make the same colours (the same fingerprint is in both tests)', () => {
  const h = createHash('sha256')
  for (const l of L.LOOKS) h.update(Buffer.from(Uint16Array.from(L.gradeTable({ look: l.id, strength: 80, fine: { warmth: 10, contrast: -5, fade: 8 } }, 9), v => Math.round(v * 4095)).buffer))
  assert.equal(h.digest('hex').slice(0, 16), 'd8bca489483b7867')
})
