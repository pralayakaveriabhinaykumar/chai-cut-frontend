import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withFreeStart, freeStartOn } from './freeStart'

const now = new Date('2026-12-22T12:00:00Z'), daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000)

test('a new account with no plan gets the Trial for 7 days, only when switched on', () => {
  assert.equal(withFreeStart('free', true, daysAgo(0), now), 'trial')
  assert.equal(withFreeStart('free', true, daysAgo(6.9), now), 'trial')
  assert.equal(withFreeStart('free', true, daysAgo(7), now), 'free')
  assert.equal(withFreeStart('free', false, daysAgo(0), now), 'free')
  assert.equal(withFreeStart('free', true, null, now), 'free')
})

test('a plan paid or given is never changed', () => {
  for (const p of ['trial', 'starter', 'creator', 'agency', 'unlimited']) assert.equal(withFreeStart(p, true, daysAgo(0), now), p)
})

test('the switch', () => {
  assert.equal(freeStartOn({ FREE_START: 'trial' }), true)
  assert.equal(freeStartOn({ FREE_START: ' Trial ' }), true)
  for (const v of [undefined, '', 'off', 'on', 'starter']) assert.equal(freeStartOn({ FREE_START: v }), false, String(v))
})
