import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRollout, rolloutOn, bucketOf } from './deviceTasks'

test('unset, empty and garbage are off', () => {
  assert.deepEqual(parseRollout(undefined), {})
  assert.deepEqual(parseRollout(''), {})
  assert.equal(rolloutOn(undefined, 'sound', 'v1'), false)
  assert.equal(rolloutOn('sound:abc', 'sound', 'v1'), false)
  assert.equal(rolloutOn('faces:100', 'sound', 'v1'), false)
})
test('0 off, 100 on, clamps', () => {
  assert.equal(rolloutOn('sound:0', 'sound', 'v1'), false)
  assert.equal(rolloutOn('sound:100', 'sound', 'v1'), true)
  assert.deepEqual(parseRollout('a:150, b:-3 ,c:20'), { a: 100, b: 0, c: 20 })
})
test('same id same answer; percent roughly right', () => {
  let on = 0
  for (let i = 0; i < 2000; i++) if (rolloutOn('sound:20', 'sound', `video-${i}`)) on++
  assert.ok(on > 300 && on < 500, `got ${on}`)
  assert.equal(rolloutOn('sound:20', 'sound', 'x'), rolloutOn('sound:20', 'sound', 'x'))
})
test('matches the website bucket (fixed values, same test in the worker)', () => {
  assert.equal(bucketOf('sound', 'abc'), 90)
  assert.equal(bucketOf('faces', '00000000-0000-0000-0000-000000000000'), 33)
})
