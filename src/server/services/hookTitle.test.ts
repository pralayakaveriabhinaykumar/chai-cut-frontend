// The hook title (14 Dec): read from clip_hooks.title, never an emoji (user: "dont add the emojis anywhere")
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hookTitleOf } from './hooks'
import { noEmoji } from '@/lib/shared/noEmoji'

test('emojis are stripped, words and spaces tidied', () => {
  assert.equal(noEmoji('మాలిక్ కొడుకా! 😂'), 'మాలిక్ కొడుకా!')
  assert.equal(noEmoji('Wait for it 🔥🔥'), 'Wait for it')
  assert.equal(noEmoji('👨‍👩‍👧 family fight'), 'family fight')
  assert.equal(noEmoji('🇮🇳 India wins'), 'India wins')
  assert.equal(noEmoji('1️⃣ rule ✅ ❤️'), '1 rule')
  assert.equal(noEmoji('👍🏽 nice'), 'nice')
})

test('a joiner inside an Indian word is kept (it is part of the spelling)', () => {
  assert.equal(noEmoji('दोस्त्‍ो'), 'दोस्त्‍ो')
})

test('hookTitleOf: a clean title, or null', () => {
  assert.deepEqual(hookTitleOf({ text: 'Why he left 😂', roman: 'Why he left 😂' }), { text: 'Why he left', roman: 'Why he left' })
  assert.deepEqual(hookTitleOf({ text: 'నువ్వు ఎందుకు', roman: null }), { text: 'నువ్వు ఎందుకు', roman: null })
  assert.equal(hookTitleOf({ text: '😂🔥' }), null)
  assert.equal(hookTitleOf({ text: '' }), null)
  assert.equal(hookTitleOf(null), null)
  assert.equal(hookTitleOf('just a string'), null)
  assert.equal(hookTitleOf({ roman: 'x' }), null)
})

test('Native / Hybrid: the version picked, laid out in one or two lines, never an emoji', async () => {
  const { hookTitleIn, hookTitleLines } = await import('@/lib/shared/hookTitle')
  const t = { text: 'టియప్ నుండి మీరు ఎంత సపోర్ట్ 😂', roman: 'T-Hub nundi meeru enta support' }
  assert.equal(hookTitleIn(t, 'native'), 'టియప్ నుండి మీరు ఎంత సపోర్ట్')
  assert.equal(hookTitleIn(t, 'hybrid'), 'T-Hub nundi meeru enta support')
  assert.equal(hookTitleIn({ text: 'Only native', roman: null }, 'hybrid'), 'Only native')
  assert.equal(hookTitleLines('one two three four'), 'one two three four')
  assert.equal(hookTitleLines('one two three four five'), 'one two three\nfour five')
  assert.equal(hookTitleLines('😂'), '')
})
