// The song of a reference reel (REF_FOLLOW), beside the reel and on the plan card. Run: npx tsx --test src/app/pro-edit/refSays.test.tsx
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { BriefCard } from './BriefCard'
import { RefSong } from './RefSong'
import { hasSound, musicSaid } from './refSays'
import { isVideoFile } from '@/lib/songRules'
import type { SongUpload } from '@/modules/upload/songUpload'
import type { ChatBrief } from '@/server/services/proEditChat'

const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const ask = (x: Partial<Parameters<typeof RefSong>[0]> = {}) => renderToStaticMarkup(<RefSong onChoose={() => {}} prompt="" own={false} silent={false} canAdd locked={false} {...x} />)

test('beside the reel: the question with two buttons, nothing chosen, and what is copied', () => {
  const html = ask(), t = words(html)
  assert.match(t, /colours, cuts and effects, and its song if you want it\. Use the song from this reel\? Yes, use it No, another song Only use music you have the right to use\./)
  assert.equal(html.match(/aria-pressed="false"/g)!.length, 2); assert.doesNotMatch(html, /aria-pressed="true"/)
  assert.match(ask({ song: true }), /aria-pressed="true"[^>]*>Yes, use it/); assert.match(ask({ song: false }), /aria-pressed="true"[^>]*>No, another song/); assert.match(words(ask({ song: false })), /I pick another song, or you add yours below\./)
})
test('it is not asked when it is settled, and why is said in one line', () => {
  for (const [x, say] of [[{ own: true, prompt: 'use the reel song' }, /Your own song plays/], [{ prompt: 'fast, no music' }, /your message says what music/], [{ prompt: 'same song as the reel', silent: false }, /Its song is used, as you wrote\. Only use music you have the right to use/], [{ silent: true }, /This reel has no sound/]] as const) {
    const html = ask(x); assert.match(words(html), say); assert.doesNotMatch(html, /<button|Use the song from this reel/)
  }
})
test('what their words settle', () => {
  for (const t of ['use the same song', 'with the song from the reel', 'use the reel’s song']) assert.equal(musicSaid(t), 'reel', t)
  for (const t of ["don't use the song from the reel", 'no music', 'use lofi music', 'a different song', 'use the song “Naatu Naatu”']) assert.equal(musicSaid(t), 'other', t)
  for (const t of ['', 'make it like this reel', 'cut it to the beat of the music', 'my trip to Goa', 'no sad songs']) assert.equal(musicSaid(t), null, t)
})
test('a video without a sound track is known from its index', async () => {
  const box = (name: string, body: Uint8Array) => { const b = new Uint8Array(8 + body.length); new DataView(b.buffer).setUint32(0, b.length); b.set(new TextEncoder().encode(name), 4); b.set(body, 8); return b }
  const file = (moov: string) => new Blob([box('ftyp', new Uint8Array(8)), box('mdat', new TextEncoder().encode('soun in the pictures')), box('moov', new TextEncoder().encode(moov))])
  assert.equal(await hasSound(file('hdlr vide')), false); assert.equal(await hasSound(file('hdlr vide hdlr soun')), true)
  assert.equal(await hasSound(new Blob(['not a video, only some words here'])), null); assert.equal(await hasSound(new Blob([])), null)
})

const choice = (say: string, song_url: string | null = 'https://x.test/ours.mp3') => ({ say, does: '', url: null, song_url })
const REEL = { id: 'ref_song', ask: 'Use the song from your reference reel?', why: 'Only use music you have the right to use.', guess: 0, choices: [choice('Yes, use it', 'https://x.test/reel.mp3'), choice('No, another song', null)] }
const OURS = { id: 'song', ask: 'Which song?', why: '', guess: 0, choices: [choice('Lofi tea'), choice('Funky house')] }
const brief: ChatBrief = { understood: 'A day out.', says: [{ label: 'Length', text: 'About 20 seconds' }, { label: 'Music', text: 'The song from your reference reel, low' }], seen: [], more_shots: 0, notes: [], ref_song: { with: 'The song from your reference reel, low', without: 'Lofi tea (calm)' }, questions: [REEL, OURS] }
const music: NonNullable<ChatBrief['music']> = { plays: 'beat', song: null, now: 'The song from your reference reel, low', tunes: [{ title: 'Song A', by: 'Singer A', why: '' }] }
const card = (b: ChatBrief) => renderToStaticMarkup(<BriefCard chatId="c" brief={b} onStarted={() => {}} desk={{ song: null, upload: {} as SongUpload, onChanged: () => {} }} />)
const no = (b: ChatBrief): ChatBrief => ({ ...b, questions: [{ ...REEL, guess: 1 }, OURS] })

test('the plan card asks, with its sound to listen to; ours are there only for a no', () => {
  const yes = card(brief)
  assert.match(yes, /Use the song from your reference reel\?/); assert.match(yes, /reel\.mp3" aria-label="Listen to the sound of your reference reel"/); assert.doesNotMatch(yes, /Which song\?|my pick/); assert.match(words(yes), /Music The song from your reference reel, low/)
  const not = card(no(brief)); assert.match(not, /Which song\?/); assert.match(words(not), /Music Lofi tea \(calm\)/)
})
test('…and in the Music part: first, with a place for their own song; names and library only for a no', () => {
  const yes = card({ ...brief, music }), at = ['data-plan-music', 'data-brief-question="ref_song"', 'Add your song', 'If you add nothing', 'data-brief-go'].map(s => yes.indexOf(s))
  assert.ok(at.every((x, i) => x > (at[i - 1] ?? -1)), at.join()); assert.match(words(yes), /If you add nothing: The song from your reference reel, low/); assert.doesNotMatch(yes, /Song A|No song yet/)
  const not = card({ ...no(brief), music }); assert.match(not, /Song A/); assert.match(not, /No song yet/); assert.match(words(not), /If you add nothing: Lofi tea \(calm\)/)
})
test('their own song is in: it is not asked', () => assert.doesNotMatch(card({ ...brief, music: { ...music, tunes: [], song: { name: 'a.mp3', line: 'Your reel is cut to its beat.' } } }), /reference reel|Which song/))
test('they speak of a reel that is not here: a place to add it, and a way on without; or which clip it is, with pictures, before anything starts', () => {
  const missing = card({ ...brief, questions: [], ref_song: undefined, ref_ask: 'missing' }); assert.match(missing, /You speak of a reference video, and it is not here/); assert.match(missing, /Add the reel to copy/); assert.match(missing, /Go on without the reel/)
  const pic = (say: string, url: string | null) => ({ ...choice(say, null), url }), which = card({ ...brief, ref_song: undefined, ref_ask: 'which', questions: [{ id: 'ref_which', ask: 'Which one is the reel to copy?', why: '', guess: 0, must: true, choices: [pic('IMG_1', 'https://x.test/1.jpg'), pic('None of these', null)] }] })
  assert.match(which, /Not among your clips\?/); assert.match(which, /class="rs-pic" src="https:\/\/x.test\/1.jpg"/); assert.match(which, /<button[^>]*disabled[^>]*data-brief-go/); assert.doesNotMatch(card(brief), /data-add-reel/)
})
test('a film chosen as the song is known by its type, or by its name', () => {
  for (const [f, is] of [[{ name: 'a.mp4', type: 'video/mp4' }, true], [{ name: 'a.mp4', type: 'audio/mp4' }, false], [{ name: 'A.MOV', type: '' }, true], [{ name: 'a.mp3', type: '' }, false]] as const) assert.equal(isVideoFile(f), is)
})
