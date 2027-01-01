import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, errorLine } from './log'

test('a failure in the logs is one line with the request’s id, and nothing personal', () => {
  const e = Object.assign(new Error('duplicate key: Key (email)=(asha.rao+x@example.com) already exists.\nsecond line'), { code: '23505' })
  const line = errorLine('app-api', e, 'req-1')
  assert.equal(line.split('\n').length, 1)
  const o = JSON.parse(line)
  assert.deepEqual([o.level, o.where, o.request, o.code], ['error', 'app-api', 'req-1', '23505'])
  assert.ok(o.at[0].includes('log.test.ts'), 'says where it happened')
  assert.doesNotMatch(line, /asha|example\.com/)
  for (const [said, secret] of [
    ['mail to ravi@shop.co.in failed', 'ravi'],
    ['bad token eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl here', 'eyJ'],
    ['Authorization: Bearer abc.def', 'abc'],
    ['GET https://files.example/raw/u/a.mp4?X-Amz-Signature=99ff&x=1 403', '99ff'],
    ['Key (title)=(My (secret) plan) already exists.', 'secret'],
    ['invalid input syntax for type uuid: "My plan"', 'plan'],
  ]) assert.ok(!blank(said).includes(secret), blank(said))
  // (still of use)
  assert.match(blank('GET https://files.example/raw/u/a.mp4?sig=1 403'), /files\.example\/raw\/u\/a\.mp4.* 403/)
  assert.equal(JSON.parse(errorLine('x', null)).message, 'null')
})
