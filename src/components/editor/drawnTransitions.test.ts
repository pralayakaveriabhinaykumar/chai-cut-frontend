// The drawn transitions' numbers: fixed here and in the export's own test (chai-cut-backend
// src/python/test_drawn_transitions.py), so the preview and the export keep drawing the same.
// Run: npx tsx --test src/components/editor/drawnTransitions.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DRAWN_KINDS, digitalRows, isDrawn, oldJitter, pixelCells, ringRadius, rng, spinFrame, vnoise } from './drawnTransitions'
import { TRANSITION_KINDS } from '@/lib/shared/transitionKinds'

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-4, `${a} is not ${b}`)

test('every drawn kind is one the export takes', () => {
  assert.deepEqual(DRAWN_KINDS.filter(k => !(TRANSITION_KINDS as readonly string[]).includes(k)), [])
  assert.ok(isDrawn('sparks') && !isDrawn('fade') && !isDrawn('cut'))
})

test('the same numbers as the export', () => {
  const r = rng(77), s = spinFrame(1080, 1920, 0.6), j = oldJitter(1080, 0.5, 750), d = digitalRows(0.5, 750), c = pixelCells(1080, 1920)
  const got = [r(), r(), r(), vnoise(2, 3.3, -1.7), ringRadius(1080, 1920, 0.4), s.half, s.ang, s.sc, s.by, j.x, j.y, j.lamp,
    d.split, d.rows.reduce((a, b) => a + Math.abs(b), 0), c.length, c.reduce((a, b) => a + b.d + b.lit + b.off + b.wd, 0)]
  const want = [0.425601, 0.04222, 0.696007, 0.445701, 1.264486, 397.900249, -0.723794, 1, 0.42, -8.318976, 11.084323, 0.925395,
    0.036111, 2.875835, 1080, 2587.461902]
  got.forEach((v, i) => near(v, want[i]))
})
