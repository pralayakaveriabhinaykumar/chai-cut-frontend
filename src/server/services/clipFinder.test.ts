import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findClips, buildLines, FINDER_FAILED, WINDOW_TRIES, type FinderWord } from './clipFinder'
import { friendlyError } from '../../lib/friendlyError'

// A few minutes of speech: lines end at the pauses (as in the worker's clipFinder.test.ts)
function speech(n: number, pauses: Record<number, number>): FinderWord[] {
  const out: FinderWord[] = []
  let t = 0
  for (let i = 0; i < n; i++) { out.push({ word: `w${i}`, start_ms: t, end_ms: t + 200 }); t += 300 + (pauses[i] ?? 0) }
  return out
}
const words = speech(180, Object.fromEntries([0, 1, 2, 3, 4, 5].flatMap(l => [[l * 30 + 11, 500], [l * 30 + 29, 400]])))
const good = '[{"start_line":1,"end_line":3,"title":"T","summary":"S","reason":"R","hook":8,"emotion":8,"story":8,"value":8,"clarity":8,"matches":true}]'
const edges = '{"start_phrase": 2, "end_phrase": 6, "why": "w"}'
assert.ok(buildLines(words).length > 3)

test('Ask AI: an answer that is not a clip list is asked again, the last try on the strong model (user, 2026-11-29)', async () => {
  const finds: Array<boolean | undefined> = []
  const ask = async (system: string, _u: string, o?: { strong?: boolean }) => {
    if (/^You check where/.test(system)) return edges
    finds.push(o?.strong)
    return finds.length < WINDOW_TRIES ? '718524036/1070624687588:</b>' : good
  }
  await findClips({ words, durationMs: 4 * 60_000, mode: { kind: 'best' }, ask, limit: 1 })
  assert.deepEqual(finds, [undefined, undefined, true])
})

test('every try failing gives plain words, and old runs\' "All 1 clip-finder windows failed" reads the same', async () => {
  let calls = 0
  await assert.rejects(findClips({ words, durationMs: 4 * 60_000, mode: { kind: 'best' }, ask: async () => { calls++; return 'nothing' }, limit: 1 }),
    (e: Error) => e.message === FINDER_FAILED)
  assert.equal(calls, WINDOW_TRIES)
  assert.equal(friendlyError(FINDER_FAILED), FINDER_FAILED)
  assert.equal(friendlyError('All 1 clip-finder windows failed'), FINDER_FAILED)
  assert.equal(friendlyError(new Error('All 3 clip-finder windows failed')), FINDER_FAILED)
})

test('a looped word from the speech reader is cut short before Ask AI sees it (user, 2026-11-29: 14,928 ல in one word)', async () => {
  const { tidyWord } = await import('./clipFinder')
  assert.equal(tidyWord('ல'.repeat(14928)), 'லலல')
  for (const w of ['ஹேங்கோவர்.', '100000', 'అమ్మమ్మ']) assert.equal(tidyWord(w), w)
  assert.equal(buildLines([{ word: 'லா', start_ms: 0, end_ms: 200 }, { word: 'ல'.repeat(5000), start_ms: 300, end_ms: 9000 }])[0].text, 'லா லலல')
})
