import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MOST, lengthOf, phoneIn, tidy, titleOf, tooLong } from './message'

test('line breaks and lists stay, what a database cannot hold goes', () => {
  assert.equal(tidy('  Hook  \r\n- one\r\n- two \u0000\u0007\n\n\n\nend\ud800 '), 'Hook\n- one\n- two\n\nend')
  assert.equal(tidy('\tషాప్ 😀\tగురించి'), 'షాప్ 😀\tగురించి'); for (const v of [null, undefined, '', ' \n ']) assert.equal(tidy(v), '')
})
test('exactly the most fits, one more is refused with how much to take out', () => {
  assert.equal(tooLong('x'.repeat(MOST)), null); assert.equal(tooLong('😀'.repeat(MOST)), null); assert.equal(tooLong(`${'తె'.repeat(MOST / 2)}\n\n  `), null)
  assert.match(tooLong('x'.repeat(MOST + 1))!, /6,001 characters long and I can read up to 6,000\. Make it 1 shorter/); assert.equal(lengthOf('😀 a'), 3)
})
test('a chat is named by its first line that says something', () => {
  assert.equal(titleOf('\n---\n  Make   it calm\nSCRIPT:'), 'Make it calm'); assert.equal(titleOf('😀'.repeat(100)).length, 160); assert.equal(titleOf('***'), '***'); assert.equal(titleOf(''), '')
})
test('a phone number, not the times of a shot list', () => { assert.equal(phoneIn('call\n98490 12345'), '98490 12345'); assert.equal(phoneIn('0-5 5-10 10-15 15-20'), undefined) })
