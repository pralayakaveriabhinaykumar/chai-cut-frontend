import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aiBrollAllowed } from './aiBrollAccess'

test('Agentic B-roll: off without the site switch; everyone with it; only the listed ones when a list is set', () => {
  const u = { id: 'AB12-cd', email: 'Ravi@Example.com' }
  assert.equal(aiBrollAllowed({}, u), false)
  assert.equal(aiBrollAllowed({ AI_BROLL_USERS: 'ravi@example.com' }, u), false, 'the list alone switches nothing on')
  assert.equal(aiBrollAllowed({ NEXT_PUBLIC_AI_BROLL: 'on' }, u), true)
  assert.equal(aiBrollAllowed({ NEXT_PUBLIC_AI_BROLL: 'on', AI_BROLL_USERS: ' sita@x.in , ravi@example.com' }, u), true)
  assert.equal(aiBrollAllowed({ NEXT_PUBLIC_AI_BROLL: 'on', AI_BROLL_USERS: 'ab12-cd' }, { id: 'AB12-cd' }), true, 'by user id')
  assert.equal(aiBrollAllowed({ NEXT_PUBLIC_AI_BROLL: 'on', AI_BROLL_USERS: 'sita@x.in' }, u), false)
})
