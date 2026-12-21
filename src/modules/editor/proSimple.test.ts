// Simple Pro mode (spec 008): a finished Pro edit opens in the editor with only what it needs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isProEditTitle, isSimplePro, SIMPLE_TOOLS, simpleLabel } from './proSimple'

test('a Pro edit is known by its title', () => {
  assert.equal(isProEditTitle('Pro edit: IMG_9167'), true)
  assert.equal(isProEditTitle('Pro edit'), false)
  assert.equal(isProEditTitle('My clip with a graphic'), false)
  assert.equal(isProEditTitle(null), false)
  assert.equal(isProEditTitle(undefined), false)
})

test('Simple mode only for a real Pro edit — a normal clip with a graphic keeps every tool', () => {
  assert.equal(isSimplePro({ title: 'Pro edit: IMG_9167', chat: null }), true)
  assert.equal(isSimplePro({ title: 'Renamed by the creator', chat: { chatId: 'c', editId: 'e' } }), true)
  assert.equal(isSimplePro({ title: 'My clip', chat: null }), false)
})

test('five tools named the way a creator thinks (Stage 3: four of them, Words first)', () => {
  assert.deepEqual([...SIMPLE_TOOLS], ['captions', 'effects', 'media', 'music'])
  assert.equal(simpleLabel('captions'), 'Words')
  assert.equal(simpleLabel('effects'), 'Graphics')
  assert.equal(simpleLabel('media'), 'B-roll')
  assert.equal(simpleLabel('music'), 'Music')
  assert.equal(simpleLabel('format'), null)
})

test('each Simple tool says in one line what it does', async () => {
  const { simpleHint } = await import('./proSimple')
  for (const t of SIMPLE_TOOLS) assert.ok((simpleHint(t) ?? '').length > 10, t)
  assert.equal(simpleHint('format'), null)
})

test('a version is traced back to its chat (the first message)', async () => {
  const { chatRootOf } = await import('./proSimple')
  const rows = [{ id: 'a', parent_id: null }, { id: 'b', parent_id: 'a' }, { id: 'c', parent_id: 'b' }]
  assert.equal(chatRootOf(rows, 'c'), 'a')
  assert.equal(chatRootOf(rows, 'a'), 'a')
  assert.equal(chatRootOf(rows, 'x'), 'x')   // (not in the list: itself)
  // (a loop in bad data never hangs)
  assert.ok(['p', 'q'].includes(chatRootOf([{ id: 'p', parent_id: 'q' }, { id: 'q', parent_id: 'p' }], 'p')))
})
