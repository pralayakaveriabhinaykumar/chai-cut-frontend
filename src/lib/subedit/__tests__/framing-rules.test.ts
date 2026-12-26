// Copy of mobileR src/editor/subedit/__tests__/framing-rules.test.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { followPath, HAIR, rectAR, slotRects } from '../frame'
import type { FBox } from '../types'

/** The editor's head rule on a made-up person: the head (hair) is framed, not the face box */

const sa = 16 / 9
const fps = 12
const trioAR = rectAR(slotRects('trio', 9 / 16)[0], 9 / 16)
const vertAR = rectAR(slotRects('vertical', 9 / 16)[0], 9 / 16)
const still = (f: FBox, n = 48) => Array.from({ length: n }, () => ({ ...f }))

test('the hair is inside the crop with air above it, in a short trio box too', () => {
  const face = { x: 0.45, y: 0.3, w: 0.07, h: 0.14 }
  for (const [layout, ar] of [['trio', trioAR], ['vertical', vertAR]] as const) {
    const path = followPath(still(face), layout, ar, sa, fps)
    for (const c of path) {
      const hairTop = face.y - HAIR * face.h
      assert.ok(c.y < hairTop - 0.02 * c.h, `${layout}: crop top ${c.y.toFixed(3)} at or below the hair ${hairTop.toFixed(3)}`)
      assert.ok(c.y + c.h > face.y + face.h, `${layout}: chin cut`)
    }
  }
})
