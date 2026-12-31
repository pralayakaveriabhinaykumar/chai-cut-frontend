// The plan card draws its Music part in each of its states (SONG_PICKS). Run: npx tsx --test src/app/pro-edit/MusicPart.test.tsx
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { BriefCard } from './BriefCard'
import { songWaits } from './MusicPart'
import type { SongState, SongUpload } from '@/modules/upload/songUpload'
import type { ChatBrief } from '@/server/services/proEditChat'

const music: NonNullable<ChatBrief['music']> = { plays: 'beat', song: null, now: 'Lofi tea (calm)', tunes: [{ title: 'Song A', by: 'Singer A', film: 'Film A', why: 'Fast, like your cuts.' }, { title: 'Song B', by: 'Singer B', why: 'Warm.' }] }
const choice = (say: string) => ({ say, does: '', url: null, song_url: 'https://x.test/ours.mp3' })
const brief: ChatBrief = { understood: 'A day out.', says: [{ label: 'Length', text: 'About 20 seconds' }, { label: 'Music', text: 'Lofi tea (calm)' }], seen: [], more_shots: 0, notes: [],
  questions: [{ id: 'story', ask: 'What is it?', why: '', guess: 0, choices: [choice('a'), choice('b')] }, { id: 'song', ask: 'Which song?', why: '', guess: 0, choices: [choice('Lofi tea'), choice('Funky house')] }] }
const draw = (b: ChatBrief, song: SongState = null) => renderToStaticMarkup(<BriefCard chatId="c" brief={b} onStarted={() => {}} desk={{ song, upload: {} as SongUpload, onChanged: () => {} }} />)
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('no Music part in the plan: exactly the card as it was, whether or not there is a song desk', () => {
  const html = draw(brief)
  assert.equal(html, renderToStaticMarkup(<BriefCard chatId="c" brief={brief} onStarted={() => {}} />))
  assert.doesNotMatch(html, /data-plan-music|No song yet/); assert.match(html, /<dt>Music<\/dt>/); assert.ok(html.indexOf('"story"') < html.indexOf('"song"'))
})
test('their song first, then the names, what plays otherwise, our library closed, and the button last', () => {
  const html = draw({ ...brief, music }), at = ['data-brief-question="story"', 'Add your song', 'Song A', 'If you add nothing', 'No song yet?', 'data-brief-question="song"', 'data-brief-go'].map(s => html.indexOf(s))
  assert.ok(at.every((x, i) => x > (at[i - 1] ?? -1)), at.join())
  assert.match(html, /<details class="mu-library"><summary>/); assert.equal(html.match(/Which song\?/g)!.length, 1); assert.doesNotMatch(html, /<dt>Music<\/dt>/)
  assert.match(words(html), /Song A Singer A · Film A Fast, like your cuts\. Upload this one/); assert.match(words(html), /you need to have the song yourself/)
  assert.match(html, /aria-label="Upload Song B"/); assert.equal(html.slice(at[1], at[4]).match(/<a |<audio|https?:/), null, 'nothing that plays or links beside the names')
})
test('no names, and no question about ours: still their song and what plays', () => {
  const t = words(draw({ ...brief, questions: [], music: { ...music, tunes: [] } }))
  assert.match(t, /Add your song/); assert.match(t, /If you add nothing: Lofi tea/); assert.doesNotMatch(t, /No song yet|suit/)
})
test('theirs is in: its name, what is done with it, how it fits, change and take out; no other songs', () => {
  const html = draw({ ...brief, music: { ...music, tunes: [], song: { name: 'naa paata.mp3', line: 'Your reel is cut to its beat.', fit: { line: 'It is slower than your clips.', try: 'A faster one would lift it.' } } } }), t = words(html)
  assert.match(t, /naa paata\.mp3 Change × .*Your reel is cut to its beat\. It is slower than your clips\. A faster one would lift it\./); assert.match(html, /aria-label="Take your song out"/)
  assert.doesNotMatch(t, /No song yet|If you add nothing|Add your song|Which song/); assert.doesNotMatch(html.slice(html.indexOf('data-brief-go')), /disabled/)
})
test('going up, not added, and the wait before the edit can start', () => {
  const up: SongState = { name: 'a.mp3', phase: 'uploading', pct: 40 }, bad: SongState = { name: 'a.pdf', phase: 'failed', pct: 0, error: 'This file is not a song I can use.' }
  assert.match(draw({ ...brief, music }, up), /role="progressbar"[^>]*aria-valuenow="40"/); assert.match(words(draw({ ...brief, music }, up)), /Keep this page open/)
  assert.match(draw({ ...brief, music }, bad), /role="alert">This file is not a song/); assert.match(words(draw({ ...brief, music }, bad)), /Choose another file/)
  assert.deepEqual([songWaits(null), /uploading/.test(songWaits(up)!), /not added/.test(songWaits(bad)!)], [null, true, true])
})
test('"How much should it focus on them?" is on the card while somebody is chosen, and says when the answer is their own', () => {
  const who = (guess: number) => ({ id: 'main', ask: 'Who?', why: '', guess, choices: [{ ...choice('A'), person: 'p1' }, choice('Nobody')] }), share = { id: 'share', ask: 'How much should it focus on them?', why: '', guess: 1, needs: 'main', said: true as const, choices: [choice('Mostly them'), choice('Them and the event'), choice('Only them')] }
  const card = (guess: number) => words(draw({ ...brief, questions: [who(guess), share] }))
  assert.match(card(0), /How much should it focus on them\?.*Them and the event as you said/); assert.doesNotMatch(card(1), /How much should it focus/)
})
