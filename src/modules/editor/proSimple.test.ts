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

test('a click on the video picks the full-screen graphic showing then (its parts may have gaps between them)', async () => {
  const { sceneAt } = await import('./proSimple')
  const scenes = [{ videoId: 'logos', start_ms: 14793, end_ms: 21033, parts: ['a', 'b'] }, { videoId: 'steps', start_ms: 38300, end_ms: 42000, parts: ['c'] }]
  const parts = [{ id: 'a', start_ms: 14793, end_ms: 17100 }, { id: 'b', start_ms: 18000, end_ms: 21033 }, { id: 'c', start_ms: 38300, end_ms: 42000 }]
  assert.equal(sceneAt(scenes, parts, 15000)?.videoId, 'logos')
  assert.equal(sceneAt(scenes, parts, 17500), null)          // (between its parts: the speaker shows)
  assert.equal(sceneAt(scenes, parts, 38300)?.videoId, 'steps')
  assert.equal(sceneAt(scenes, parts, 42000), null)
  assert.equal(sceneAt([], parts, 15000), null)
})

test('a graphic that shares the screen with the speaker is a split screen (the speaker is drawn inside it); the end card is full screen', async () => {
  const { sceneShape } = await import('./proSimple')
  assert.equal(sceneShape({ placement: 'presenter', shape: 'split_top_60' }), 'split')
  assert.equal(sceneShape({ placement: 'presenter', shape: 'inset_cards' }), 'split')
  assert.equal(sceneShape({ placement: 'full' }), 'full')
  assert.equal(sceneShape({}), 'full')
  assert.equal(sceneShape(null), 'full')
})

test('a block on the Simple timeline: its place in % of the video; a very short one stays clickable; never past the end', async () => {
  const { spanPct } = await import('./proSimple')
  assert.deepEqual(spanPct(25000, 50000, 100000), [25, 25])
  assert.deepEqual(spanPct(1000, 1100, 100000), [1, 0.6])          // (0.1 s: at least 0.6 % wide)
  assert.deepEqual(spanPct(99800, 100000, 100000), [99.4, 0.6])     // (kept inside at the end)
  assert.deepEqual(spanPct(-500, 2000, 100000), [0, 2])
  assert.deepEqual(spanPct(0, 1000, 0), [0, 0])
})

test('a Pro edit audio track is music (the song under it) or a sound effect (short, at a graphic), named from its file', async () => {
  const { audioKind, soundName } = await import('./proSimple')
  assert.equal(audioKind(107933), 'music')
  assert.equal(audioKind(1500), 'sound')
  assert.equal(audioKind(5000), 'music')                     // (5 s and up: a piece of music)
  assert.equal(soundName('pro_edits/0ce/edit/67_page-turn.wav'), 'page turn')
  assert.equal(soundName('pro_edits/0ce/edit/72_sweep-long.wav'), 'sweep long')
  assert.equal(soundName('music/uploads/My Song.mp3'), 'My Song')
  assert.equal(soundName(''), 'sound')
})

test('a level slider (0–100) that sounds even: 100 = full volume, each step the same change in loudness, 0 = silent', async () => {
  const { levelOf, volumeOf } = await import('./proSimple')
  assert.equal(levelOf(1), 100)
  assert.equal(levelOf(0), 0)
  assert.equal(volumeOf(0), 0)
  assert.equal(volumeOf(100), 1)
  // the Pro edit's song under speech (0.038, about -28 dB) sits a little under half way — not at "4 %"
  const l = levelOf(0.038)
  assert.ok(l > 35 && l < 50, `level ${l}`)
  // round trip
  for (const v of [0.038, 0.2, 0.5]) assert.ok(Math.abs(volumeOf(levelOf(v)) - v) / v < 0.05, String(v))
  // tiny volumes don't go below 1 (not "off" when they are on)
  assert.equal(levelOf(0.0001), 1)
})

test('after a change is sent, the chat says what happens to the edits made in the editor', async () => {
  const { handEditsNote } = await import('./proSimple')
  assert.equal(handEditsNote({ kept: false, notKept: [], older: false }), null)
  assert.equal(handEditsNote({ kept: true, notKept: [], older: false }), 'Your edits from the editor go with this change.')
  assert.equal(handEditsNote({ kept: true, notKept: ['the new song', 'the colours of the Side card'], older: false }),
    'Your edits from the editor go with this change — except the new song and the colours of the Side card: make those again after it.')
  assert.equal(handEditsNote({ kept: false, notKept: ['the new song'], older: false }), 'The new song from the editor can\'t go with a change: make it again after it.')
  assert.match(handEditsNote({ kept: false, notKept: [], older: true }) ?? '', /made before/)
})
