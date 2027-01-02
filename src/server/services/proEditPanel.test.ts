import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { firstDraft, swap, type Draft, type ReelPanel } from '@/app/pro-edit/reelCuts'
import { bringStep, cover, takeStep, uncover } from '@/app/pro-edit/reelKinds'
import { dance, steps, vlog, voice } from '@/app/pro-edit/reelKinds.fixture'
process.env.PRO_EDIT_USERS = 'all'

// "Edit video" for a reel, the site's side. A throwaway Postgres (it makes its own stand-in tables, so never the site's):
//   DATABASE_URL=postgres://postgres@127.0.0.1:55482/web DB_SSL=off npx tsx --test src/server/services/proEditPanel.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
const id = (x: string) => `00000000-0000-0000-0000-0000000000${x}`, U = id('a1'), U2 = id('a2'), V = [id('b1'), id('b2'), id('b3'), id('b4')], THEIRS = id('c1')
const scene = { id: 'title0', template: 'reel_title', duration_ms: 1500, width: 1080, height: 1920, look: { palette: {} }, data: { kind: 'opening', style: 'poster', text: 'Goa', kicker: '' } }
const PANEL = (more: Partial<ReelPanel> = {}): ReelPanel => ({ v: 1, fps: 30, from_ms: 0, reel_frames: 160, fonts: ['Anton-Regular'], song: { name: 's', on: true, db: 0, seconds: 60, key: 'pro_edits/x/panel_song.mp3', beats: [0, 500], beside: true }, clips: Object.fromEntries(V.map(v => [v, { title: 'x', duration_ms: 9000, width: 1920, height: 1080 }])),
  cuts: V.map((v, n) => ({ n, window: `w${n}`, clip: v, shot: 0, what: 's', frames: 40, parts: [{ start_ms: 1000, end_ms: 2333, frames: 40 }], x: [0.5, 0.5], box: [0, 0, 1, 1], room: { start_ms: 0, end_ms: 9000 } })),
  moments: [{ window: 'm1', clip: V[0], shot: 0, what: 'sea', start_ms: 5000, end_ms: 7000, room: { start_ms: 0, end_ms: 9000 }, x: [0.5, 0.5], box: [0, 0, 1, 1] }, { window: 'm2', clip: V[1], shot: 0, what: 'car', start_ms: 5000, end_ms: 7000, room: { start_ms: 0, end_ms: 9000 }, x: [0.5, 0.5], box: [0, 0, 1, 1], lock: 'private' }],
  titles: [{ n: 0, kind: 'opening', from: 4, frames: 40, on: true, text: 'Goa', kicker: '', font: null, color: null, spot: 'low', scene }], end: null, ...more })
let sql: typeof import('@/lib/db').default, svc: typeof import('./proEditPanel'), chat: typeof import('./proEditChat'), storage: Server
const files: Record<string, unknown> = {}
before(async () => {
  if (!LOCAL) return
  Object.assign(process.env, { PRO_EDIT: 'on', REEL_PANEL: 'on' })
  storage = createServer((q, r) => { const f = Object.keys(files).find(k => q.url!.includes(k)); if (!f) { r.writeHead(404).end(); return } const body = JSON.stringify(files[f]); r.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }).end(body) })
  await new Promise<void>(done => storage.listen(0, '127.0.0.1', done))
  Object.assign(process.env, { R2_ENDPOINT: `http://127.0.0.1:${(storage.address() as { port: number }).port}`, R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x' })
  sql = (await import('@/lib/db')).default; svc = await import('./proEditPanel'); chat = await import('./proEditChat')
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY, user_id uuid, title text, status text, duration_ms int, storage_path text, proxy_path text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, result jsonb, error text, created_at timestamptz DEFAULT now())`
  await sql`INSERT INTO users VALUES (${U}), (${U2})`
  for (const [i, v] of V.entries()) await sql`INSERT INTO videos (id, user_id, title, status, duration_ms, storage_path, proxy_path) VALUES (${v}, ${U}, 'x', 'ready', 9000, ${`raw/${i}.mp4`}, ${i ? `raw/${i}_proxy.mp4` : null})`
  await sql`INSERT INTO videos (id, user_id, storage_path) VALUES (${THEIRS}, ${U2}, 'raw/secret.mp4')`
})
after(async () => { if (LOCAL) { await sql.end({ timeout: 2 }); storage.close() } })
const made = async (result: object, parent: string | null = null, panel?: object) => { const [r] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status, result, parent_id) VALUES (${V[0]}, ${U}, ${sql.json(V)}, 'done', ${sql.json(result as never)}, ${parent}) RETURNING id`; if (panel) files[`pro_edits/${r.id}/panel.json`] = panel; return r.id as string }
const status = (code: number, says: RegExp) => (e: { status?: number; message: string }) => { assert.equal(e.status, code, e.message); assert.match(e.message, says); return true }
const changed = (f: (d: Draft) => void): Draft => { const d = firstDraft(PANEL()); f(d); return d }

test('opened with links to its clips, its song and its pictures; saved as one more job of the same chat, exactly as set', opts, async () => {
  const e = await made({ panel: true, final_key: 'f.mp4' }, null, PANEL()); files[`pro_edits/${e}/cards.json`] = { cards: [{ window: 'w0', picture: 'p0.jpg' }, { window: 'w1', picture: null }], spare: [{ window: 'm1', picture: 'm1.jpg' }] }
  const o = await svc.getPanel(U, e, e)
  assert.match(o.clips[V[0]]!, /raw\/0\.mp4/); assert.match(o.clips[V[1]]!, /raw\/1_proxy\.mp4/, 'the light copy where there is one'); assert.match(o.song_url!, /panel_song\.mp3/); assert.match(o.pictures.m1!, /m1\.jpg/); assert.equal(o.pictures.w1, undefined); assert.equal(o.of, e)
  assert.equal((await chat.getChat(U, e)).messages[0].panel, true)
  const d = changed(d => { d.cuts[1].frames = 30; d.cuts[2].skip = -10; d.cuts[2].frames = 50; d.titles[0].text = 'Goa, June'; d.titles[0].font = 'Anton-Regular' })
  const { id: next } = await svc.sendPanel(U, e, e, { ...d, junk: 1 }), [j] = await sql`SELECT type, payload FROM jobs WHERE payload->>'pro_edit_job_id' = ${next}`, [r] = await sql`SELECT parent_id, prompt, user_id FROM pro_edit_jobs WHERE id = ${next}`
  assert.deepEqual([j.type, j.payload.panel, j.payload.parent_id, r.parent_id, r.user_id], ['pro_edit', d, e, e, U]); assert.equal(r.prompt, 'Edited by hand: 2 shots longer or shorter, words')
  // two people, or two tabs: the second waits, and then is told the reel is another one now
  await assert.rejects(svc.sendPanel(U, e, e, d), status(409, /being made now/))
  await sql`UPDATE pro_edit_jobs SET status = 'done', result = ${sql.json({ panel: true, final_key: 'g' })} WHERE id = ${next}`; await assert.rejects(svc.sendPanel(U, e, e, d), status(409, /has changed since/))
})
test('a version that changed nothing opens as the reel it stands on', opts, async () => {
  const e = await made({ panel: true, final_key: 'f' }, null, PANEL()), kept = await made({ panel: true, final_key: 'f', state_of: e }, e), o = await svc.getPanel(U, e, kept)
  assert.deepEqual([o.edit_id, o.of, o.panel.cuts.length], [kept, e, 4]); assert.ok((await svc.sendPanel(U, e, kept, changed(d => { d.song.db = -3 }))).id)
})
test('refused: somebody else\'s, an older reel, the switch off, a clip deleted, and lists that cannot be', opts, async () => {
  const e = await made({ panel: true, final_key: 'f' }, null, PANEL()), ok = changed(d => { d.cuts.pop() })
  await assert.rejects(svc.getPanel(U2, e, e), status(404, /Not found/)); await assert.rejects(svc.sendPanel(U2, e, e, ok), status(404, /Not found/))
  const old = await made({ final_key: 'f' }); await assert.rejects(svc.getPanel(U, old, old), status(409, /made before/)); assert.equal((await chat.getChat(U, old)).messages[0].panel, undefined)
  process.env.REEL_PANEL = ''; try { await assert.rejects(svc.getPanel(U, e, e), status(404, /Not found/)); await assert.rejects(svc.sendPanel(U, e, e, ok), status(404, /Not found/)); assert.equal((await chat.getChat(U, e)).messages[0].panel, undefined) } finally { process.env.REEL_PANEL = 'on' }
  await assert.rejects(svc.sendPanel(U, e, e, changed(() => {})), status(400, /Nothing was changed/)); await assert.rejects(svc.sendPanel(U, e, e, changed(d => { d.cuts.length = 2 })), status(400, /at least 3/)); await assert.rejects(svc.sendPanel(U, e, e, changed(d => { d.cuts.forEach(c => { c.frames = 1000 }) })), status(400, /3 to 60 seconds/)); await assert.rejects(svc.sendPanel(U, e, e, changed(d => { d.from_ms = 59_000 })), status(400, /song ends/))
  const bad: unknown[] = [null, 'x', {}, { ...ok, cuts: 'x' }, { ...ok, from_ms: -1 }, { ...ok, from_ms: '0' }, { ...ok, song: { on: true, db: 99 } }, ...[{ n: 9 }, { n: 1 }, { window: 'nowhere' }, { window: 'm2' }, { window: 'w1' }, { frames: 2 }, { frames: 1e9 }, { frames: 40.5 }, { skip: 1e9 }, { slide_ms: Infinity }, { slide_ms: '1' }].map(x => ({ ...ok, cuts: [{ ...ok.cuts[0], ...x }, ...ok.cuts.slice(1)] }))]
  for (const b of bad) await assert.rejects(svc.sendPanel(U, e, e, b), status(400, /could not be read/), JSON.stringify(b)?.slice(0, 120))
  assert.equal((await sql`SELECT 1 FROM pro_edit_jobs WHERE parent_id = ${e}`).length, 0, 'none of it made a job')
  // a clip deleted while it was open: said; without its shot the reel can be saved
  await sql`UPDATE videos SET user_id = ${U2} WHERE id = ${V[3]}`
  try { assert.equal((await svc.getPanel(U, e, e)).clips[V[3]], null); await assert.rejects(svc.sendPanel(U, e, e, changed(d => { d.song.db = 2 })), status(409, /was deleted/)); assert.ok((await svc.sendPanel(U, e, e, ok)).id) } finally { await sql`UPDATE videos SET user_id = ${U} WHERE id = ${V[3]}` }
})
test('words are cut to size, a face or a colour we do not have is not taken, a last card is not made up', opts, () => {
  const d = svc.cleanDraft({ ...changed(() => {}), titles: [{ n: 0, on: true, text: ` a\n${'x'.repeat(200)}`, kicker: '', font: '../x', color: 'red', spot: 'up' }, { n: null, on: true, text: 'second' }, { n: 7, on: true, text: 'z' }], end: { on: true, text: 'Bye' } }, PANEL())
  assert.equal(d.titles.length, 1); assert.deepEqual([d.titles[0].text.length, d.titles[0].font, d.titles[0].color, d.titles[0].spot, d.end], [60, null, null, 'low', null])
  assert.equal(svc.cleanDraft({ ...changed(() => {}), titles: [{ n: null, on: true, text: 'Goa' }] }, PANEL({ titles: [] })).titles[0].text, 'Goa')
})

test('stage 2: ways, effects, speed, colours and a song go to the worker only as this reel can have them', opts, async () => {
  const rich = PANEL({ look: 'auto', looks: ['auto', 'natural'], songs: [{ name: 'funk', moods: [], seconds: 60, bpm: 120, key: 'panel_songs/funk.mp3', beats: [0, 500], downbeats: [0], drop_ms: null }] }); rich.cuts.forEach(c => { c.enter = 'cut' }); Object.values(rich.clips).forEach(c => { c.fps = 30 })
  const wild = { ...firstDraft(rich), look: 'natural' } as Record<string, unknown>; wild.cuts = firstDraft(rich).cuts.map((c, i) => ({ ...c, ...([{ enter: 'flash', fx: ['grain', 'grain', 'evil'] }, { enter: 'rm -rf', speed: 40 }, { speed: 2, look: 'natural' }, { look: 'url(x)' }][i]) }))
  const d = svc.cleanDraft(wild, rich), bare = firstDraft(rich).cuts; assert.deepEqual(d.cuts, [{ ...bare[0], enter: 'flash', fx: ['grain'] }, bare[1], { ...bare[2], speed: 2, look: 'natural' }, bare[3]]); assert.equal(d.look, 'natural')
  // (a reel its worker made before all this: none of it is sent)
  assert.deepEqual(svc.cleanDraft(wild, PANEL()).cuts, bare); assert.equal(svc.cleanDraft({ ...wild, song: { on: true, db: 0, use: { name: 'funk' } } }, PANEL()).song.use, undefined)
  assert.throws(() => svc.cleanDraft({ ...wild, song: { on: true, db: 0, use: { name: 'nope' } } }, rich), status(400, /could not be read/))
  const e = await made({ panel: true, final_key: 'f' }, null, rich), o = await svc.getPanel(U, e, e); assert.match(o.songs.funk!, /panel_songs\/funk\.mp3/); assert.equal(o.own_song, false)
  // a song of their own: only their own upload, under the switch songs have
  Object.assign(process.env, { TALK_SONG: 'on', REEL_SONG: 'on' })
  try {
    assert.equal((await svc.getPanel(U, e, e)).own_song, true)
    const mine = `pro_edit_songs/${U}/${id('d1')}.mp3`, sent = (key: string) => ({ ...firstDraft(rich), song: { on: true, db: 0, use: { own: true, key, name: 'Naa <b>paata' } } })
    await assert.rejects(svc.sendPanel(U, e, e, sent(`pro_edit_songs/${U2}/${id('d1')}.mp3`)), status(404, /not found/)); await assert.rejects(svc.sendPanel(U, e, e, sent(mine)), status(409, /not here any more/))
    files[mine] = 'x'; const { id: next } = await svc.sendPanel(U, e, e, sent(mine)), [j] = await sql`SELECT payload FROM jobs WHERE payload->>'pro_edit_job_id' = ${next}`
    assert.equal(j.payload.song_key, mine); assert.deepEqual(j.payload.panel.song, { on: true, db: 0, use: { own: true } }); assert.doesNotMatch(j.payload.song_name, /</)
  } finally { delete process.env.TALK_SONG; delete process.env.REEL_SONG }
})

test('the other kinds: what the page can make of them is sent as it is, and nothing the page cannot make', opts, async () => {
  // (their clips are the ones of this person)
  const its = (p: ReelPanel, as: Record<string, string>): ReelPanel => JSON.parse(JSON.stringify(p).replace(/"clip":"(\w+)"/g, (_, c) => `"clip":"${as[c]}"`).replace(/"clips":\{.*?\}\}/, `"clips":${JSON.stringify(Object.fromEntries(Object.entries(p.clips).map(([k, v]) => [as[k], v])))}`)), to = (d: object) => { assert.ok('draft' in d, JSON.stringify(d)); return d.draft as Draft }
  const as = { v: V[0], a: V[0], b: V[1], c: V[2], d: V[3] }, kinds: [ReelPanel, (p: ReelPanel, d: Draft) => Draft, RegExp][] = [
    [its(voice(), as), (p, d) => to(swap(p, d, 0, 'e@1')), /1 shot swapped/], [its(vlog(), as), (p, d) => to(cover(p, to(uncover(p, d, 3)), 0, 'e@1', 30, [])), /shot/],
    [its(dance(), { main: V[1], phone: V[2], sky: V[3] }), (p, d) => to(cover(p, d, 3, 'look3s0', 190, [])), /1 shot put in/], [its(steps(), as), (p, d) => to(bringStep(p, to(takeStep(p, d, 'step1')), 'step2')), /1 step out, 1 step back in/]]
  for (const [p, change, says] of kinds) {
    const e = await made({ panel: true, final_key: 'f' }, null, p), o = await svc.getPanel(U, e, e), d = change(p, firstDraft(p)), junk = { ...d, look: 'natural', cuts: d.cuts.map(c => ({ ...c, enter: 'flash', fx: ['grain'], speed: 2, look: 'reel' })), song: { ...d.song, use: { name: 'funk' } } }
    assert.match(o.song_url!, p.kind === 'dance' ? /raw\/1_proxy\.mp4/ : /panel_song\.mp3/, `${p.kind}: what is heard`); assert.ok(Object.values(o.clips).every(Boolean))
    const { id: next } = await svc.sendPanel(U, e, e, junk), [j] = await sql`SELECT payload FROM jobs WHERE payload->>'pro_edit_job_id' = ${next}`, [r] = await sql`SELECT prompt FROM pro_edit_jobs WHERE id = ${next}`
    assert.deepEqual(j.payload.panel, JSON.parse(JSON.stringify(d)), p.kind); assert.match(r.prompt, says)
  }
  const [v, g, k, s] = kinds.map(x => x[0]), send = async (p: ReelPanel, f: (d: Draft) => void) => { const e = await made({ panel: true, final_key: 'f' }, null, p), d = firstDraft(p); f(d); return svc.sendPanel(U, e, e, d) }
  await assert.rejects(send(v, d => { d.cuts.pop() }), status(400, /every moment of it needs a picture/)); await assert.rejects(send(v, d => { d.cuts[0].window = 'face' }), status(400, /could not be read/)); await assert.rejects(send(g, d => { d.cuts[1].window = 'l@1' }), status(400, /could not be read/))
  await assert.rejects(send(k, d => { d.from_ms = 15000 }), status(400, /recording ends/)); await assert.rejects(send(k, d => { d.song = { on: false, db: 5 } }), status(400, /Nothing was changed/)); await assert.rejects(send(s, d => { d.cuts[3].frames = 60 }), status(400, /result is seen/)); await assert.rejects(send(s, d => { d.cuts[1].frames = 36_001 }), status(400, /could not be read/))
  // the clip that is heard was deleted: nothing taken out can help, and that is said
  await sql`UPDATE videos SET user_id = ${U2} WHERE id = ${V[1]}`
  try { await assert.rejects(send(k, d => { d.cuts.pop() }), status(409, /with the recording was deleted/)) } finally { await sql`UPDATE videos SET user_id = ${U} WHERE id = ${V[1]}` }
})
