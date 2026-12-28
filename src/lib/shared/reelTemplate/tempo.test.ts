import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CODE_SOUNDS } from '../../../modules/editor/soundList'
import { MUSIC_TEMPO, musicTempo, nearestTempo, tempoGap } from './tempo'

test('half and double the tempo count as the same; otherwise the gap is the share between them', () => {
  assert.equal(tempoGap(120, 120), 0)
  assert.equal(tempoGap(60, 120), 0)
  assert.equal(tempoGap(120, 60), 0)
  assert.ok(Math.abs(tempoGap(126, 120) - 0.05) < 1e-9)
  assert.ok(Math.abs(tempoGap(114, 120) - 0.05) < 1e-9)
  assert.ok(Math.abs(tempoGap(63, 120) - 0.05) < 1e-9, 'twice 63 is 126: 5 % away')
  assert.ok(Math.abs(tempoGap(90, 120) - 0.25) < 1e-9, 'three quarters is a quarter away, not near: only half and double count')
  assert.equal(tempoGap(0, 120), Infinity, 'no tempo is never near')
})

test('the nearest tempo first; a song with no beat is left out; the same input gives the same order', () => {
  const songs = [{ id: 'a', tempo: 100, score: 0.9 }, { id: 'b', tempo: 61, score: 0.9 }, { id: 'c', tempo: 0, score: 0 }, { id: 'd', tempo: 118, score: 0.9 }, { id: 'e', tempo: 118, score: 0.9 }]
  assert.deepEqual(nearestTempo(120, songs).map(s => s.id), ['b', 'd', 'e', 'a'])
  assert.deepEqual(nearestTempo(120, songs, 0.02).map(s => s.id), ['b', 'd', 'e'], 'only those within 2 %')
  assert.deepEqual(nearestTempo(0, songs), [], 'a reel with no beat has no nearest song')
})

test('the tempo of every song in our music list is saved beside it, measured once', () => {
  const music = CODE_SOUNDS.filter(s => s.kind === 'music')
  assert.ok(music.length > 0)
  assert.deepEqual(music.filter(s => !musicTempo(s.id)).map(s => s.id), [], 'every song has its tempo')
  assert.deepEqual(Object.keys(MUSIC_TEMPO).filter(id => !music.some(s => s.id === id)), [], 'and nothing else is there')
  for (const s of music) {
    const m = musicTempo(s.id)!
    assert.ok(m.tempo === 0 || (m.tempo >= 30 && m.tempo <= 250), `${s.id}: a tempo of ${m.tempo}`)
    assert.ok(m.score >= 0 && m.score <= 1)
    assert.ok(m.beats.every((b, i) => b >= 0 && b <= s.seconds * 1000 + 50 && (i === 0 || b > m.beats[i - 1])), `${s.id}: beats in order, inside the song (its length in the list is to a tenth of a second)`)
  }
  assert.equal(musicTempo('not-a-song'), null)
})
