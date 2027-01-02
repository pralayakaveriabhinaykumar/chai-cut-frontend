import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Row } from '@/app/pro-edit/ShotCards'
process.env.PRO_EDIT_USERS = 'all'

// The row of shot cards: the site's side of it. A throwaway Postgres (it makes its own stand-in tables, so never the site's):
//   DATABASE_URL=postgres://postgres@127.0.0.1:55482/web DB_SSL=off npx tsx --test src/server/services/proEditCards.test.ts
const LOCAL = /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? ''), opts = { skip: LOCAL ? false : 'needs a local throwaway DATABASE_URL' }
const U = '00000000-0000-0000-0000-0000000000a1', U2 = '00000000-0000-0000-0000-0000000000a2', V = '00000000-0000-0000-0000-0000000000b1'
const card = (window: string, k: number, more: object = {}) => ({ window, what: `shot ${window}`, fills_ms: 9000, start_ms: k * 1000, end_ms: (k + 1) * 1000, beats: 2, picture: `pro_edits/x/cards/${k}.jpg`, ...more })
const SAVED = { kind: 'music', fewest: 3, song: 'lofi-tea', cards: ['a', 'b', 'c', 'd'].map((w, k) => card(w, k, w === 'c' ? { drop: true, label: 'Goa', written: 'Day one' } : {})), spare: [{ window: 'x', what: 'shot x', fills_ms: 5000, picture: null, out: true }, { window: 'y', what: 'shot y', fills_ms: 500, picture: null }] }
let sql: typeof import('@/lib/db').default, chat: typeof import('./proEditChat'), storage: Server, files: Record<string, unknown> = {}
before(async () => {
  if (!LOCAL) return
  process.env.PRO_EDIT = 'on'
  storage = createServer((q, r) => { const f = Object.keys(files).find(k => q.url!.includes(k)); if (!f) { r.writeHead(404).end(); return } r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(files[f])) })
  await new Promise<void>(done => storage.listen(0, '127.0.0.1', done))
  Object.assign(process.env, { R2_ENDPOINT: `http://127.0.0.1:${(storage.address() as { port: number }).port}`, R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x' })
  sql = (await import('@/lib/db')).default; chat = await import('./proEditChat')
  await sql`DROP TABLE IF EXISTS pro_edit_briefs, pro_edit_jobs, jobs, transcript_words, transcripts, videos, users CASCADE`
  await sql`CREATE TABLE users (id uuid PRIMARY KEY)`
  await sql`CREATE TABLE videos (id uuid PRIMARY KEY, user_id uuid, title text, status text, duration_ms int, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE transcripts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, language text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text, payload jsonb, status text, created_at timestamptz DEFAULT now())`
  await sql`CREATE TABLE pro_edit_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), video_id uuid, user_id uuid, prompt text, video_ids jsonb, parent_id uuid, status text DEFAULT 'queued', progress int DEFAULT 0, stage jsonb, result jsonb, error text, created_at timestamptz DEFAULT now())`
  await sql`INSERT INTO users VALUES (${U}), (${U2})`; await sql`INSERT INTO videos VALUES (${V}, ${U}, 'trip', 'ready', 9000)`
})
after(async () => { if (LOCAL) { await sql.end({ timeout: 2 }); storage.close() } })
const made = async (result: object, parent: string | null = null, saved?: object) => { const [r] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status, result, parent_id) VALUES (${V}, ${U}, ${sql.json([V])}, 'done', ${sql.json(result as never)}, ${parent}) RETURNING id`; if (saved) files[`pro_edits/${r.id}/cards.json`] = saved; return r.id as string }
const row = (s: string) => [...s].map((window, place) => ({ window, place })), status = (code: number, says: RegExp) => (e: { status?: number; message: string }) => { assert.equal(e.status, code, e.message); assert.match(e.message, says); return true }

test('the row is shown with its pictures, and sent back as one change to that reel, by the same job as a message', opts, async () => {
  const id = await made({ cards: true, final_key: 'f' }, null, SAVED), shown = await chat.getCards(U, id, id)
  assert.deepEqual([shown.edit_id, shown.cards.map(c => c.window).join(''), shown.cards[2].drop, shown.spare[0].out], [id, 'abcd', true, true]); assert.match(shown.cards[0].url!, /cards\/0\.jpg/); assert.ok(!('picture' in shown.cards[0]))
  assert.equal((await chat.getChat(U, id)).messages[0].cards, true)
  const { id: next } = await chat.sendCards(U, id, id, [{ window: 'x', place: 0 }, { window: 'c', place: 2 }, { window: 'b', place: 3, more: 'junk' }]), [j] = await sql`SELECT payload FROM jobs WHERE payload->>'pro_edit_job_id' = ${next}`, [e] = await sql`SELECT parent_id, prompt FROM pro_edit_jobs WHERE id = ${next}`
  assert.deepEqual([j.payload.cards, j.payload.parent_id, j.payload.style], [[{ window: 'x', place: 0 }, { window: 'c', place: 2 }, { window: 'b', place: 3 }], id, e.prompt]); assert.equal(e.prompt, 'Edited by hand: 2 shots out, 1 shot in, another order')
  await assert.rejects(chat.sendCards(U, id, id, row('bacd')), status(409, /Wait for this edit to finish/))
})
test('refused in words: not theirs, nothing changed, unknown shots, too few, an older reel; and what kind of reel it is', opts, async () => {
  const id = await made({ cards: true, final_key: 'f' }, null, SAVED)
  await assert.rejects(chat.getCards(U2, id, id), status(404, /Not found/)); await assert.rejects(chat.sendCards(U2, id, id, row('bacd')), status(404, /Not found/))
  await assert.rejects(chat.sendCards(U, id, id, row('abcd')), status(400, /Nothing was changed/))
  for (const bad of [null, 'x', row('abcq'), [{ window: 'a', place: 7 }, ...row('bcd')], [{ window: 'a', place: '0' }, ...row('bcd')]]) await assert.rejects(chat.sendCards(U, id, id, bad), (e: { status?: number }) => e.status === 400)
  await assert.rejects(chat.sendCards(U, id, id, row('ab')), status(400, /at least 3 shots/))
  // a version that changed nothing: the row is that of the reel it stands on, and it says why
  const kept = await made({ cards: true, final_key: 'f', state_of: id, cards_refused: 'Two look the same.' }, id)
  assert.equal((await chat.getCards(U, id, kept)).cards.length, 4); assert.equal((await chat.getChat(U, id)).messages[1].cards_refused, 'Two look the same.')
  await sql`INSERT INTO jobs (type, payload) VALUES ('pro_edit', ${sql.json({ pro_edit_job_id: kept, cards: row('bacd') })})`; assert.deepEqual((await chat.getChat(U, id)).messages.map(m => m.cards_sent), [null, row('bacd')], 'the row that was refused, to go on from')
  await assert.rejects(chat.sendCards(U, id, id, row('bacd')), status(409, /has changed since/))
  const kinds: [object, string | undefined][] = [[{ montage: {} }, 'music'], [{ voiceover: {} }, 'voice'], [{ voiceover: {}, own_sound: { kind: 'vlog' } }, 'vlog'], [{ own_sound: { kind: 'performance' } }, 'dance'], [{ tutorial: {} }, 'tutorial'], [{ look: {} }, undefined]]
  for (const [row, kind] of kinds) assert.equal(chat.kindOf(row), kind)
  const steps = await made({ cards: true, final_key: 'f', changeable: false }, null, { ...SAVED, kind: 'steps', fewest: 2 }); await assert.rejects(chat.sendCards(U, steps, steps, row('a')), status(400, /at least 2 steps/))
  const { id: less } = await chat.sendCards(U, steps, steps, row('abcd').slice(1)); assert.equal((await sql`SELECT prompt FROM pro_edit_jobs WHERE id = ${less}`)[0].prompt, 'Edited by hand: 1 step out')
  const old = await made({ final_key: 'f' }); await assert.rejects(chat.getCards(U, old, old), status(409, /made before/)); assert.equal((await chat.getChat(U, old)).messages[0].cards, false)
  process.env.PRO_EDIT = ''; try { await assert.rejects(chat.getCards(U, id, id), status(404, /Not found/)); await assert.rejects(chat.sendCards(U, id, id, row('bacd')), status(404, /Not found/)) } finally { process.env.PRO_EDIT = 'on' }
})

const shots = { ...SAVED, edit_id: 'e', cards: SAVED.cards.map(c => ({ ...c, url: null })), spare: SAVED.spare.map(c => ({ ...c, url: null })) } as never, html = (more: object = {}) => renderToStaticMarkup(createElement(Row, { chatId: 'c', shots, refused: null, first: null, onSent: () => {}, ...more }))
test('on the screen: every card says what it is, one is in the tab order, the tools have names; nothing to send until something is changed', () => {
  const h = html()
  assert.match(h, /aria-label="Shot 3 of 4: shot c, Goa, 1\.0 s, on the drop\. Written here: Day one"/); assert.equal(h.match(/tabindex="0"/gi)?.length, 1)
  for (const b of ['← Earlier', 'Later →', 'Swap', 'Take out', 'Bring one in']) assert.ok(h.includes(`${b}</button>`), b)
  assert.ok(!h.includes('Make the reel again'))
})
test('on the screen: a refusal is said on the row, with the row that was sent still there; a short shot has its repair; and steps are not moved', () => {
  const h = html({ refused: 'Two look almost the same.', first: row('bacd') })
  assert.match(h, /role="alert">Two look almost the same\./); assert.match(h, /aria-label="Shot 1 of 4: shot b/); assert.ok(h.includes('Make the reel again'))
  // (the card on a long place: it is said, and one tap puts it right)
  const short = { ...(shots as { spare: object[] }), cards: (shots as { cards: { window: string; end_ms: number; start_ms: number }[] }).cards.map((c, i) => ({ ...c, fills_ms: i ? 9000 : 1200, end_ms: i === 1 ? 3000 : c.end_ms, start_ms: c.start_ms })) }, w = html({ shots: short, first: row('bacd') })
  assert.match(w, /“shot a” is too short for place 2: it can fill 1\.2 s and the place is 2\.0 s\./); assert.match(w, /sc-fix">Exchange it with shot 1, “shot b”/); assert.match(w, /Too short for this place"/)
  // each kind says what it is, and shows only what can be done with it
  const steps = html({ shots: { ...(shots as object), kind: 'steps', locks: { move: 'The steps stay in order.', swap: 'Not swapped.' } } }); assert.ok(steps.includes('The steps stay in order. Not swapped.') && steps.includes('Step 1 of 4') && steps.includes('>Take out<') && !steps.includes('Earlier') && !steps.includes('>Swap<') && !steps.includes('sc-grip'))
})
