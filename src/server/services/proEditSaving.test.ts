import test from 'node:test'
import assert from 'node:assert/strict'
import { stillSaving } from './proEditChat'

test('an edit is waited for while it is being saved, never for ever, and an old one that cannot be changed is not', () => {
  const at = new Date('2026-12-31T00:00:00Z'), now = at.getTime() + 500_000
  assert.equal(stillSaving({ saving: true, changeable: false, seconds: 400 }, at, now), true)
  assert.equal(stillSaving({ saving: true, changeable: false, seconds: 400 }, at.toISOString(), now), true)
  assert.equal(stillSaving({ saving: false, changeable: true, seconds: 400 }, at, now), false)
  assert.equal(stillSaving({ changeable: false, seconds: 400 }, at, now), false)
  assert.equal(stillSaving({ saving: true, changeable: false, seconds: 400 }, at, now + 40 * 60_000), false)
  assert.equal(stillSaving(null, at, now), false)
})
