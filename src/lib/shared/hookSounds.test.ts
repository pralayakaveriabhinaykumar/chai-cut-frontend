// Spec 013 (user, 23 Dec): the hook's sound effects are ordinary sound pieces on the timeline, listed in the Hook panel,
// each one changeable (the picked sound REPLACES it at the same spot) or removable; "back to the hook's own sounds".
// Run: npx tsx --test src/lib/shared/hookSounds.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hookSoundLabel, hookSoundPieces, useSoundFor, ownSoundFor, missingHookSounds, savedHookSounds, keptHookSounds, withHookSounds, hookSoundRows, librarySoundName, isHookSoundFile, soundsOfHookGoingIn, LIBRARY_LUFS, type HookSound } from './hookSounds'

// a Shocking hook (8.4 s): a riser and a boom on the same moment, as the engine hands them over
const shocking: HookSound[] = [
  { slot: 0, name: 'riser_hit', at_ms: 2160, ms: 1240, storage_path: 'hooks/u/h1_fx0.m4a', lufs: -24.5 },
  { slot: 1, name: 'boom', at_ms: 3010, ms: 2400, storage_path: 'hooks/u/h1_fx1.m4a', lufs: -27.0 },
]
let n = 0
const ids = () => `id-${++n}`

test('plain names for the engine\'s effects, and a readable fallback for a new one', () => {
  assert.equal(hookSoundLabel('bright_hit'), 'Hit')
  assert.equal(hookSoundLabel('riser_hit'), 'Riser')
  assert.equal(hookSoundLabel('rewind'), 'Rewind sound')
  assert.equal(hookSoundLabel('drone'), 'Background drone')
  assert.equal(hookSoundLabel('some_new_thing'), 'Some new thing')
})

test('the hook\'s effects become sound pieces at their spots in the clip, each tagged as the hook\'s', () => {
  const got = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  assert.equal(got.length, 2)
  const [a, b] = got
  assert.deepEqual([a.track.start_ms, a.track.end_ms, b.track.start_ms, b.track.end_ms], [2160, 3400, 3010, 5410])
  assert.equal(a.track.storage_path, 'hooks/u/h1_fx0.m4a')
  assert.equal(a.track.volume, 1)                       // (the engine's own file is already at its level)
  assert.equal(a.track.duck_under_speech, false)        // (the engine already kept it off the words)
  assert.deepEqual(a.tag, { hook: 'v9', slot: 0, name: 'riser_hit', own: 'hooks/u/h1_fx0.m4a', own_ms: 1240, lufs: -24.5 })
  assert.notEqual(a.track.id, b.track.id)
})

test('a hook that is not at 0 (moved later): its effects follow its start', () => {
  const [a] = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 5000, newId: ids })
  assert.deepEqual([a.track.start_ms, a.track.end_ms], [7160, 8400])
})

test('an old hook (made before effects were handed over) or one with effects off: no pieces', () => {
  assert.deepEqual(hookSoundPieces(undefined, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids }), [])
  assert.deepEqual(hookSoundPieces([], { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids }), [])
})

test('Change: a 30 s song picked for a 2.4 s boom plays only in the boom\'s spot, fading out, at the boom\'s loudness', () => {
  const [, boom] = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const t = useSoundFor(boom.track, boom.tag, { storage_path: 'library/fs-1.mp3', ms: 30000 })
  assert.equal(t.storage_path, 'library/fs-1.mp3')
  assert.equal(t.id, boom.track.id)                      // (the same piece: undo and the Hook panel follow it)
  assert.deepEqual([t.start_ms, t.end_ms, t.offset_ms ?? 0], [3010, 5410, 0])
  assert.equal(t.fade_out, true)
  // the library is levelled to -16 LUFS; the boom was -27: 11 dB down
  assert.ok(Math.abs(t.volume - 10 ** (-11 / 20)) < 1e-9, String(t.volume))
})

test('Change: a picked sound shorter than the spot plays whole, without a fade', () => {
  const [riser] = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const t = useSoundFor(riser.track, riser.tag, { storage_path: 'library/kn-pop.mp3', ms: 400 })
  assert.deepEqual([t.start_ms, t.end_ms], [2160, 2560])
  assert.equal(t.fade_out, false)
})

test('Change: the loudness is kept within sensible bounds (an effect the engine made very quiet or very loud)', () => {
  const [riser] = hookSoundPieces([{ ...shocking[0], lufs: -70 }], { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  assert.ok(useSoundFor(riser.track, riser.tag, { storage_path: 'x', ms: 500 }).volume >= 0.05)
  const [loud] = hookSoundPieces([{ ...shocking[0], lufs: 0 }], { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  assert.equal(useSoundFor(loud.track, loud.tag, { storage_path: 'x', ms: 500 }).volume, 1)   // (never over 1: the editor's preview plays at most 1, so the export must too)
  const [unknown] = hookSoundPieces([{ ...shocking[0], lufs: null }], { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  assert.equal(useSoundFor(unknown.track, unknown.tag, { storage_path: 'x', ms: 500 }).volume, 1)
  assert.equal(LIBRARY_LUFS, -16)
})

test('Change after the user moved the piece: it stays where the user put it', () => {
  const [riser] = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const moved = { ...riser.track, start_ms: 4000, end_ms: 5240 }
  const t = useSoundFor(moved, riser.tag, { storage_path: 'x', ms: 9000 })
  assert.deepEqual([t.start_ms, t.end_ms], [4000, 5240])
})

test('Back to the hook\'s own: the engine\'s file again, its length, full volume, no fade', () => {
  const [, boom] = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const changed = useSoundFor(boom.track, boom.tag, { storage_path: 'library/fs-1.mp3', ms: 30000 })
  const back = ownSoundFor(changed, boom.tag)
  assert.deepEqual([back.storage_path, back.start_ms, back.end_ms, back.volume, back.fade_out, back.offset_ms ?? 0],
    ['hooks/u/h1_fx0.m4a'.replace('fx0', 'fx1'), 3010, 5410, 1, false, 0])
})

test('Back to the hook\'s own: the effects the user removed are the ones to put back', () => {
  const pieces = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const tags = Object.fromEntries(pieces.map(p => [p.track.id, p.tag]))
  const kept = [pieces[1].track]                                         // (the riser was removed)
  assert.deepEqual(missingHookSounds(shocking, 'v9', kept, tags).map(s => s.slot), [0])
  assert.deepEqual(missingHookSounds(shocking, 'v9', pieces.map(p => p.track), tags), [])
  assert.deepEqual(missingHookSounds(shocking, 'OTHER-HOOK', kept, tags).map(s => s.slot), [0, 1])   // (another hook's tags don't count)
})

test('the tags kept beside the clip (clips.layers.hookSounds): only well-formed ones come back', () => {
  const ok = { hook: 'v9', slot: 1, name: 'boom', own: 'hooks/u/h1_fx1.m4a', own_ms: 2400, lufs: -27 }
  assert.deepEqual(savedHookSounds({ hookSounds: { a: ok, b: { hook: 'v9' }, c: null } }), { a: ok })
  assert.deepEqual(savedHookSounds(null), {})
  assert.deepEqual(savedHookSounds({ hookSounds: 'junk' }), {})
})

test('only this user\'s own hook effect files get a playable link', () => {
  assert.equal(isHookSoundFile('hooks/u1/c1/h1_fx0.wav', 'u1'), true)
  assert.equal(isHookSoundFile('hooks/u1/c1/h1-2_fx7.wav', 'u1'), true)
  assert.equal(isHookSoundFile('hooks/u2/c1/h1_fx0.wav', 'u1'), false)       // (another user's)
  assert.equal(isHookSoundFile('hooks/u1/c1/h1.mp4', 'u1'), false)            // (the hook video itself)
  assert.equal(isHookSoundFile('hooks/u1/../u2/h1_fx0.wav', 'u1'), false)
  assert.equal(isHookSoundFile('hooks/u1/c1/h1_fx9.wav', 'u1'), false)        // (past the 8 a look hands over)
  assert.equal(isHookSoundFile('audio/u1/x.mp3', 'u1'), false)
  assert.equal(isHookSoundFile('hooks/u1/c1/h1_fx0.wav', ''), false)
})

test('saving: tags of pieces no longer in the clip are dropped (removed, or gone with the hook)', () => {
  const pieces = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const tags = Object.fromEntries(pieces.map(p => [p.track.id, p.tag]))
  const kept = keptHookSounds(tags, [pieces[1].track])
  assert.deepEqual(Object.keys(kept), [pieces[1].track.id])
  assert.deepEqual(keptHookSounds(tags, []), {})
})

test('the Hook panel\'s list: the hook in the clip\'s sounds, in time order, each marked if changed', () => {
  const pieces = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const tags = Object.fromEntries(pieces.map(p => [p.track.id, p.tag]))
  const changed = useSoundFor(pieces[0].track, pieces[0].tag, { storage_path: 'audio/u1/fs-2.mp3', ms: 800 })
  const moved = { ...pieces[1].track, start_ms: 100, end_ms: 2500 }
  const song = { ...pieces[0].track, id: 'song', storage_path: 'audio/u1/song.mp3' }
  const rows = hookSoundRows([changed, moved, song], tags, 'v9')
  assert.deepEqual(rows.map(r => [r.id, r.label, r.changed, r.was]), [[moved.id, 'Boom', false, undefined], [changed.id, 'Library sound', true, 'Riser']])
  assert.deepEqual(hookSoundRows([changed, moved], tags, 'OTHER'), [])          // (another hook's sounds aren't listed)
})

test('a changed row shows the new sound\'s name (kept in its file name) and what it replaced (user, 24 Dec)', () => {
  const pieces = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const tags = Object.fromEntries(pieces.map(p => [p.track.id, p.tag]))
  const cricket = useSoundFor(pieces[0].track, pieces[0].tag, { storage_path: 'audio/u1/1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f--Awkward-Cricket.mp3', ms: 800 })
  const [row] = hookSoundRows([cricket], tags, 'v9')
  assert.deepEqual([row.label, row.changed, row.was], ['Awkward Cricket', true, 'Riser'])
  // (names with their own dashes or dots keep them as spaces; an empty name falls back)
  assert.equal(librarySoundName('audio/u1/k--Crowd-Ooh-v2.0.mp3'), 'Crowd Ooh v2.0')
  assert.equal(librarySoundName('audio/u1/k--.mp3'), 'Library sound')
  assert.equal(librarySoundName('audio/u1/old-song.mp3'), 'Library sound')
})

test('saving: the tags go beside the clip\'s rows; none left → the rows as they were', () => {
  const pieces = hookSoundPieces(shocking, { clipId: 'c1', hookVideoId: 'v9', startMs: 0, newId: ids })
  const tags = Object.fromEntries(pieces.map(p => [p.track.id, p.tag]))
  const rows = { v: 1 as const, rows: ['a'], cut: [], parts: [] }
  const out = withHookSounds(rows, tags, [pieces[0].track]) as { rows: string[]; hookSounds: Record<string, unknown> }
  assert.deepEqual([out.rows, Object.keys(out.hookSounds)], [['a'], [pieces[0].track.id]])
  assert.equal(withHookSounds(rows, tags, []), rows)
  assert.deepEqual(savedHookSounds(withHookSounds(null, tags, [pieces[1].track])), { [pieces[1].track.id]: pieces[1].tag })   // (read back the same)
})

// (24 Dec, QA clip be3a83a0) a new hook went in with none of its 2 effects: the server lists them on its looks only,
// and the editor puts the hook in from the hook itself (after Make hook, Put in clip, Try another, a style change)
test('the hook going in brings its look\'s effects when the hook itself has no list', () => {
  const look = { video_id: 'v9', sounds: shocking }
  assert.deepEqual(soundsOfHookGoingIn({ hook_video_id: 'v9', looks: [{ video_id: 'v8', sounds: [shocking[1]] }, look] }), shocking)
  assert.deepEqual(soundsOfHookGoingIn({ hook_video_id: 'v9', sounds: [shocking[0]], looks: [look] }), [shocking[0]])  // (a picked look's own list wins)
  assert.deepEqual(soundsOfHookGoingIn({ hook_video_id: 'v9', looks: [{ video_id: 'v8', sounds: shocking }] }), [])     // (another look's are not its)
  assert.deepEqual(soundsOfHookGoingIn({ hook_video_id: 'v9' }), [])                                                    // (a hook made before 23 Dec: inside it)
  assert.deepEqual(soundsOfHookGoingIn({ hook_video_id: null, looks: [look] }), [])
})
