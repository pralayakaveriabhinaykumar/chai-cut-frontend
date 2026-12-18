import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { SOUND_GROUPS, findSounds } from './soundCatalog'
import { CODE_SOUNDS as SOUNDS } from './soundList'

test('every sound has its file, a known group, a licence row and its own id', () => {
  const licences = new Map(readFileSync('src/modules/editor/soundLibrary.licences.csv', 'utf8').trim().split('\n').slice(1).map(l => [l.split(',')[0], l]))
  assert.equal(new Set(SOUNDS.map(s => s.id)).size, SOUNDS.length)
  for (const s of SOUNDS) {
    assert.match(s.id, /^(fs|kn|hk)-[a-z0-9-]+$/)
    assert.ok(existsSync(`public/sounds/${s.id}.mp3`), `${s.id} has no file`)
    assert.ok(SOUND_GROUPS[s.kind].some(g => g.id === s.group), `${s.id}: group ${s.group}`)
    assert.match(licences.get(s.id) ?? '', /,CC0,/, `${s.id} has no CC0 row`)
    assert.ok(s.seconds > 0 && s.wave.length === 36)
  }
  assert.equal(readdirSync('public/sounds').length, SOUNDS.length)
})

test('no group is empty', () => {
  for (const kind of ['music', 'sfx'] as const) for (const g of SOUND_GROUPS[kind]) assert.ok(SOUNDS.some(s => s.kind === kind && s.group === g.id), g.id)
})

test('search: by name, by extra word, by group, start of a word, nothing for nonsense', () => {
  const names = (q: string) => findSounds(SOUNDS, q).map(s => s.name)
  assert.ok(names('duck').length === 3)
  assert.ok(names('quack').includes('Two Ducks'))
  assert.ok(names('INDIAN').includes('Pressure Cooker'))
  assert.ok(names('who').includes('Whoosh'))
  assert.ok(names('lo-fi').length >= 5)
  assert.deepEqual(names('zzzz'), [])
  assert.equal(names('  ').length, SOUNDS.length)
})
