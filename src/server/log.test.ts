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
    ['invalid input syntax for type uuid: "My\nplan"', 'plan'],
    ['Unexpected token A, "Asha Rao p"... is not valid JSON', 'Asha'],
    ['connect postgresql://user:hunter2@db.internal:5432/x failed', 'hunter2'],
    ['{"access_token":"ya29.a0AfB_x"}', 'ya29'],
    ['refreshToken=8f2c1d9e77 refused', '8f2c'],
    ['X-Amz-Signature=99ffaa11 mismatch', '99ff'],
    ['GET /reset-password/Zk3uQeRty 404', 'Zk3u'],
    ['Invalid code 482913', '482913'],
    ['to asha%40example.com', 'asha'],
    ['to asha@localhost', 'asha'],
  ]) assert.ok(!blank(said).includes(secret), blank(said))
  assert.equal(JSON.parse(errorLine('x', Object.assign(new Error('a'), { code: 'asha@example.com' }))).code, '[email]')
  // (still of use)
  for (const plain of ['Request failed with status code 404', 'ffmpeg exited with code 137', 'error code 23505', 'Invalid code path', 'error code: ECONNRESET', 'relation "app_taps" does not exist', 'password authentication failed for user "postgres"']) assert.equal(blank(plain), plain)
  assert.match(blank('GET https://files.example/raw/u/a.mp4?sig=1 403'), /files\.example\/raw\/u\/a\.mp4.* 403/)
  assert.equal(JSON.parse(errorLine('x', null)).message, 'null')
})
