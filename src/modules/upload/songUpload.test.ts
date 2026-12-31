import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SONG_MAX_BYTES, checkSongFile } from '@/lib/songRules'
import { createSongUpload, type SongState } from './songUpload'

// The creator's own song on the Pro edit page (TALK_SONG): which files are taken, and the upload's states. No network, no database:
//   npx tsx --test src/modules/upload/songUpload.test.ts

const MP3 = { name: 'Naa song.mp3', type: 'audio/mpeg', size: 5_000_000 }

test('sound files and videos are taken, by their name and not by what the browser calls them', () => {
  for (const [name, type, mime] of [['a.mp3', '', 'audio/mpeg'], ['A.M4A', 'audio/x-m4a', 'audio/mp4'], ['a.wav', 'text/html', 'audio/wav'], ['reel.MOV', 'video/quicktime', 'video/quicktime'], ['a.mp4', '', 'video/mp4']]) {
    const got = checkSongFile({ name, type, size: 10 })
    assert.ok(got.ok, name); assert.equal(got.type, mime); assert.equal(got.ext, name.split('.').pop()!.toLowerCase())
  }
  // (some phones give a file with no ending)
  assert.deepEqual([checkSongFile({ name: 'song', type: 'audio/mpeg', size: 1 }), checkSongFile({ name: 'clip', type: 'video/mp4', size: 1 })].map(x => x.ok && x.ext), ['m4a', 'mp4'])
})
test('anything else is refused with what to do: a playlist, a picture, an empty file, one too large', () => {
  const why = (f: { name: string; type: string; size: number }) => { const g = checkSongFile(f); return g.ok ? null : [g.status, g.error] as const }
  for (const f of [{ name: 'a.m3u8', type: 'audio/x-mpegurl' }, { name: 'x', type: 'audio/x-mpegurl' }, { name: 'a.mid', type: 'audio/midi' }, { name: 'a.jpg', type: 'image/jpeg' }, { name: 'a.html', type: 'audio/mpeg' }, { name: 'x', type: '' }]) {
    const w = why({ ...f, size: 5 }); assert.equal(w?.[0], 415, f.name); assert.match(w![1], /MP3, M4A or WAV/)
  }
  assert.deepEqual(why({ ...MP3, size: 0 })?.[0], 400)
  assert.equal(why({ ...MP3, size: NaN })?.[0], 400)
  assert.equal(why({ ...MP3, size: SONG_MAX_BYTES }), null)
  assert.deepEqual(why({ ...MP3, size: SONG_MAX_BYTES + 1 })?.[0], 413); assert.match(why({ ...MP3, size: SONG_MAX_BYTES + 1 })![1], /200 MB/)
})

/** The upload with everything around it pretended: each call to storage waits until the test ends it */
function rig(o: { online?: boolean; ask?: (n: number) => unknown } = {}) {
  const seen: SongState[] = [], dropped: string[] = [], puts: { done(): void; fail(): void; pct(n: number): void; signal: AbortSignal }[] = []
  const net = { online: o.online ?? true }
  let asked = 0
  const up = createSongUpload({
    onChange: s => seen.push(s), online: () => net.online, drop: k => { dropped.push(k) },
    ask: async () => { const n = ++asked, bad = o.ask?.(n); if (bad) throw bad; return { key: `k${n}`, url: `u${n}`, headers: {} } },
    put: (_u, _f, _h, pct, signal) => new Promise((ok, no) => { signal.addEventListener('abort', () => no(new Error('stopped'))); puts.push({ done: ok, fail: () => no(new Error('network')), pct, signal }) }),
  })
  return { up, dropped, puts, net, asked: () => asked, now: () => seen.at(-1) ?? null, tick: () => new Promise(r => setTimeout(r, 0)) }
}
const file = (f = MP3) => f as unknown as File

test('it goes up with progress, and is ready with its key', async () => {
  const r = rig(); void r.up.pick(file()); await r.tick()
  assert.deepEqual([r.now()!.phase, r.now()!.pct, r.now()!.name], ['uploading', 0, 'Naa song.mp3'])
  r.puts[0].pct(41); assert.equal(r.now()!.pct, 41)
  r.puts[0].done(); await r.tick()
  assert.deepEqual([r.now()!.phase, r.now()!.key], ['ready', 'k1'])
})
test('a wrong or too large file never leaves the phone, and there is nothing to retry', async () => {
  for (const f of [{ name: 'a.pdf', type: 'application/pdf', size: 9 }, { ...MP3, size: SONG_MAX_BYTES + 1 }]) {
    const r = rig(); await r.up.pick(file(f)); assert.deepEqual([r.now()!.phase, r.now()!.canRetry, r.asked()], ['failed', false, 0])
  }
})
test('a wrong file picked over a good song leaves the good song', async () => {
  const r = rig(); void r.up.pick(file()); await r.tick(); r.puts[0].done(); await r.tick()
  await r.up.pick(file({ name: 'a.pdf', type: 'application/pdf', size: 9 }))
  assert.deepEqual([r.now()!.phase, r.now()!.key, r.dropped], ['ready', 'k1', []]); assert.match(r.now()!.error!, /MP3/)
})
test('failed: said so, and Try again sends the same file', async () => {
  const r = rig(); void r.up.pick(file()); await r.tick(); r.puts[0].fail(); await r.tick()
  assert.deepEqual([r.now()!.phase, r.now()!.canRetry], ['failed', true]); assert.match(r.now()!.error!, /did not upload/)
  void r.up.retry(); await r.tick(); r.puts[1].done(); await r.tick()
  assert.deepEqual([r.now()!.phase, r.now()!.key, r.dropped], ['ready', 'k2', ['k1']], 'the first try may have arrived: it goes')
})
test('the connection lost is told as that', async () => {
  const r = rig(); void r.up.pick(file()); await r.tick(); r.net.online = false; r.puts[0].fail(); await r.tick()
  assert.match(r.now()!.error!, /internet/); assert.equal(r.now()!.canRetry, true)
})
test('refused by the site: its own words; a refusal of the file is not tried again', async () => {
  const no = (status: number, message: string) => Object.assign(new Error(message), { status })
  const a = rig({ ask: () => no(413, 'Too big, says the site.') }); await a.up.pick(file()); assert.deepEqual([a.now()!.error, a.now()!.canRetry], ['Too big, says the site.', false])
  const b = rig({ ask: () => no(503, 'x') }); await b.up.pick(file()); assert.equal(b.now()!.canRetry, true); assert.match(b.now()!.error!, /did not upload/)
  const c = rig({ ask: () => no(401, 'Unauthorized') }); await c.up.pick(file()); assert.match(c.now()!.error!, /[Ss]ign in/)
})
test('removed, replaced or the page left: the upload stops and what arrived is deleted', async () => {
  const r = rig(); void r.up.pick(file()); await r.tick(); r.up.remove(); await r.tick()
  assert.equal(r.puts[0].signal.aborted, true); assert.deepEqual([r.now(), r.dropped], [null, ['k1']])
  void r.up.pick(file()); await r.tick(); r.puts[1].done(); await r.tick()
  void r.up.pick(file({ ...MP3, name: 'b.mp3' })); await r.tick(); r.puts[2].done(); await r.tick()
  assert.deepEqual([r.now()!.key, r.dropped], ['k3', ['k1', 'k2']])
  r.up.remove(); assert.deepEqual(r.dropped, ['k1', 'k2', 'k3'])
})
test('a song that is being sent or was sent is the edit\'s: never deleted from here', async () => {
  const r = rig(); void r.up.pick(file()); await r.tick(); r.puts[0].done(); await r.tick()
  r.up.sending(true); r.up.remove(); assert.deepEqual([r.dropped, r.now()!.key], [[], 'k1'], 'the page left while it was sent')
  r.up.sending(false); assert.equal(r.now()!.key, 'k1', 'not taken: it is still here to send again')
  r.up.sent(); assert.deepEqual([r.now(), r.dropped], [null, []])
  r.up.remove(); assert.deepEqual(r.dropped, [])
})
