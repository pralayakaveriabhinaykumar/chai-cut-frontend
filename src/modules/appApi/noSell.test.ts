import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NOT_INCLUDED, noSell } from './noSell'

// Every app API error goes through noSell (respond.ts error): the website's own messages, made right for the app
test('the website’s selling messages keep their facts and lose what sells', () => {
  const cases: [string, string][] = [
    ['This needs 30 credits and you have 4. Top up or upgrade to continue.', 'This needs 30 credits and you have 4.'],
    ['Uploading needs a plan. Start with the ₹49 Trial pack (try everything, paid once) or choose a plan.', 'Uploading needs a plan.'],
    ['Delete a video to make room, or upgrade for more space.', 'Delete a video to make room.'],
    ['Your plan has room for 1 brand kit. Upgrade for more.', 'Your plan has room for 1 brand kit.'],
  ]
  for (const [from, to] of cases) assert.equal(noSell(from), to, from)
  assert.equal(noSell('Choose a plan to upload more.'), NOT_INCLUDED)
  for (const m of ['Wrong email or password.', 'Not found', 'Please sign in again']) assert.equal(noSell(m), m)
})
