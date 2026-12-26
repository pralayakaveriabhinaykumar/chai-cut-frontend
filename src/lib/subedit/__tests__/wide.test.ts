// Copy of mobileR src/editor/subedit/__tests__/wide.test.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
/// <reference types="node" />
/**
 * Zoomed-out shots with nobody to follow (wide.ts): framed where the eye goes in the whole picture, not on a small
 * face at the edge. Run: npm run test:subedit
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { subEdit } from '../index'
import { DEFAULT_OPTIONS, type Cast, type CastFrame, type SubEditOptions } from '../types'

const PORTRAIT = 9 / 16
const opts = (o: Partial<SubEditOptions> = {}): SubEditOptions => ({ ...DEFAULT_OPTIONS, style: 'film', ...o })

/** The whole stage: small faces, one of them alone at the right edge, nobody talking; the eye drawn to the middle */
function hall(withAttention: boolean, faceH = 0.045): Cast {
  const w = faceH / 1.6
  const frames: CastFrame[] = Array.from({ length: 96 }, (_, i) => ({
    t: Math.round((i * 1000) / 12),
    s: [
      { p: 0, x: 0.93, y: 0.4, w, h: faceH, k: 'f' as const, s: -1, m: 0.05 },
      { p: 1, x: 0.45, y: 0.45, w: w * 0.8, h: faceH * 0.8, k: 'f' as const, s: -1, m: 0.05 },
    ],
    ...(withAttention && i % 3 === 0 ? { ac: [0.5, 0.5, 0.15] } : {}),
  }))
  return {
    version: 1, fps: 12, width: 1920, height: 1080, startMs: 0, endMs: 8000, cuts: [], voice: frames.map(() => 0.1),
    people: [0, 1].map((id) => ({ id, seenMs: 8000, alive: true, bestMs: 0, bestBox: [0, 0, 0, 0] })), frames, timings: {},
  }
}

const middleOf = (c: Cast, ms: number) => {
  const r = subEdit(c, opts(), PORTRAIT)
  const s = r.sections.find((x) => x.startMs <= ms && ms < x.endMs)!
  const b = s.layout === 'vertical' ? s.slots[0].path[0] : { x: 0, w: 1 }
  return b.x + b.w / 2
}

test('a zoomed-out shot with nobody to follow is framed where the eye goes, not in a corner', () => {
  const before = middleOf(hall(false), 4000), after = middleOf(hall(true), 4000)
  // (without the attention reading nothing changes)
  assert.ok(Math.abs(after - 0.5) < 0.05, `the middle of the stage (${after.toFixed(2)}, was ${before.toFixed(2)})`)
})

test('a shot with a face big enough to follow keeps following it', () => {
  const c = hall(true, 0.2)
  assert.deepEqual(subEdit(c, opts(), PORTRAIT).sections, subEdit(hall(false, 0.2), opts(), PORTRAIT).sections)
})
