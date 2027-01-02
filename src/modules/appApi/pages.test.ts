import { test, after } from 'node:test'
import assert from 'node:assert/strict'

// Needs a local database: DATABASE_URL (…@127.0.0.1:5439/rp) DB_SSL=off
const local = ['127.0.0.1', 'localhost'].includes(URL.parse(process.env.DATABASE_URL ?? '')?.hostname ?? '')
const live = { skip: local ? false : 'DATABASE_URL is not a local database' }
const ids: string[] = []
const sqlOf = async () => (await import('@/lib/db')).default
after(async () => {
  if (!local) return
  const sql = await sqlOf()
  for (const id of ids) await sql`DELETE FROM users WHERE id = ${id}`
  await sql.end({ timeout: 2 })
})
const ask = (q: string) => new Request(`http://x/api${q}`)

test('a picture’s link is the same all through an hour, and another in the next', async () => {
  process.env.R2_ENDPOINT ??= 'http://127.0.0.1:9'
  const { steadyLink } = await import('./data')
  const at = Date.UTC(2027, 0, 2, 10, 0, 1)
  const a = await steadyLink('posters/a.jpg', at), b = await steadyLink('posters/a.jpg', at + 59 * 60_000), c = await steadyLink('posters/a.jpg', at + 60 * 60_000)
  assert.ok(a); assert.equal(a, b); assert.notEqual(a, c)
})

test('what isn’t a page is refused; no limit is the whole list', async () => {
  const { pageOf } = await import('./data')
  const id = crypto.randomUUID()
  assert.equal(pageOf(ask('')), null)
  assert.deepEqual(pageOf(ask(`?limit=30&after=1798800000.123456~${id}`)), { limit: 30, after: { at: '1798800000.123456', id } })
  for (const q of ['?limit=0', '?limit=101', '?limit=x', '?limit=2.5', '?limit=30&after=x', `?limit=30&after=1~${id}`, "?limit=30&after=1.123456~' OR 1=1"]) assert.throws(() => pageOf(ask(q)), { status: 400 })
})

test('500 videos and 250 clips: pages give each exactly once, in the whole list’s order, also made at the same moment; only theirs; the first page is quick', live, async () => {
  const sql = await sqlOf()
  const { videos, allClips, pageOf } = await import('./data')
  const mk = async () => { const [u] = await sql`INSERT INTO users (email) VALUES (${`pages-${crypto.randomUUID()}@x.test`}) RETURNING id`; ids.push(u.id as string); return u.id as string }
  const me = await mk(), other = await mk()
  // (every three made in the same microsecond: a page's edge falls between them)
  await sql`INSERT INTO videos (user_id, source_type, title, status, created_at, poster_path) SELECT ${me}, 'upload', 'v' || n, 'ready', now() - make_interval(secs => (n / 3) * 1.000001), 'p/' || n FROM generate_series(1, 500) n`
  await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${other}, 'upload', 'theirs', 'ready')`
  const [v] = await sql`SELECT id FROM videos WHERE user_id = ${me} LIMIT 1`
  await sql`INSERT INTO clips (video_id, start_ms, end_ms, status, created_at) SELECT ${v.id}, 0, 30000, 'draft', now() - make_interval(secs => n / 3) FROM generate_series(1, 250) n`

  const walk = async <T extends { id: string }>(one: (q: string) => Promise<{ list: T[]; next: string | null }>) => {
    const all: string[] = []; let next: string | null = null, pages = 0
    do { const r = await one(`?limit=30${next ? `&after=${encodeURIComponent(next)}` : ''}`); all.push(...r.list.map(x => x.id)); next = r.next; pages++ } while (next && pages < 99)
    return { all, pages }
  }
  const whole = (await videos(me)).videos.map(x => x.id)
  assert.equal(whole.length, 500)
  const got = await walk(async q => { const r = await videos(me, pageOf(ask(q))); return { list: r.videos, next: r.next } })
  assert.deepEqual(got.all, whole); assert.equal(got.pages, 17)
  const clips = await walk(async q => { const r = await allClips(me, pageOf(ask(q))); return { list: r.clips, next: r.next } })
  assert.equal(new Set(clips.all).size, 250); assert.equal(clips.all.length, 250)
  assert.deepEqual(clips.all.slice(0, 100), (await allClips(me)).clips.map(x => x.id))

  const t: number[] = []
  for (let i = 0; i < 7; i++) { const s = performance.now(); await videos(me, { limit: 30, after: null }); t.push(performance.now() - s) }
  const mid = t.sort((a, b) => a - b)[3]
  console.log(`first page of 30 from 500: ${mid.toFixed(0)} ms (middle of 7)`)
  assert.ok(mid < 150, `${mid} ms`)
})
