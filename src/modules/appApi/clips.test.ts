import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// The phone app's clip routes (clips.ts: Make my clips, the clip page, export, download, finished work), called as the
// app calls them, against QA's database:
//   DATABASE_URL=… AUTH_SECRET=… R2_*=… npx tsx --test src/modules/appApi/clips.test.ts
// The credits tests switch credits on for this process only (QA runs with them off) and check that a failed export
// and a failed Make my clips run give their credits back, as on the website. The jobs they queue are for test videos
// with no file and are failed at once, so no worker ever makes anything from them.
const HAS_ALL = !!process.env.DATABASE_URL && !!process.env.AUTH_SECRET && !!process.env.R2_ENDPOINT
const live = { skip: HAS_ALL ? false : 'DATABASE_URL / AUTH_SECRET / R2 not set' }

test('a clip’s file name keeps its title in any language, without characters a phone can’t save', async () => {
  const { fileNameFor } = await import('./clips')
  assert.equal(fileNameFor('The best bit'), 'The best bit.mp4')
  assert.equal(fileNameFor('మంచి క్షణం'), 'మంచి క్షణం.mp4')
  assert.equal(fileNameFor('a/b:c?'), 'abc.mp4')
  assert.equal(fileNameFor(null), 'Shortcut clip.mp4')
  assert.equal(fileNameFor('   '), 'Shortcut clip.mp4')
})

const BASE = 'http://localhost/api/app/v1'
const req = (method: string, path: string, token: string, body?: unknown) => new NextRequest(`${BASE}/${path}`, {
  method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const params = <T>(p: T) => ({ params: Promise.resolve(p) })

const ids: string[] = []
let alice = '', bob = '', tA = '', tB = ''
let video = '', clip = '', autoClip = '', bobVideo = ''

before(async () => {
  if (!HAS_ALL) return
  const sql = (await import('@/lib/db')).default
  const { issueSession } = await import('./tokens')
  const { grant, ensureCreditsSchema } = await import('@/server/services/credits')
  await ensureCreditsSchema()
  const mk = async (tag: string) => {
    const [u] = await sql`INSERT INTO users (email, "emailVerified") VALUES (${`app-clips-${tag}-${Date.now()}@example.com`}, now()) RETURNING id`
    ids.push(u.id as string); return u.id as string
  }
  alice = await mk('alice'); bob = await mk('bob')
  await sql`INSERT INTO admin_plan_grants (user_id, plan, granted_by, reason) VALUES (${alice}, 'creator', 'app-clips-test', 'test')`
  await grant(alice, { kind: 'plan', amount: 500, expiresAt: null, sourceRef: `app-clips-test:${alice}` })
  tA = (await issueSession(alice)).accessToken
  tB = (await issueSession(bob)).accessToken
  // (a storage path with no file behind it: nothing can ever be made from it)
  ;[{ id: video }] = await sql`INSERT INTO videos (user_id, source_type, title, status, duration_ms, storage_path)
    VALUES (${alice}, 'upload', 'Podcast ep 1', 'ready', 600000, ${`raw/${alice}/app-clips-test-none.mp4`}) RETURNING id`
  ;[{ id: bobVideo }] = await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${bob}, 'upload', 'Bob only', 'ready') RETURNING id`
  ;[{ id: clip }] = await sql`INSERT INTO clips (video_id, start_ms, end_ms, title) VALUES (${video}, 1000, 31000, 'The best bit') RETURNING id`
  const [run] = await sql`INSERT INTO ai_edit_jobs (video_id, clip_count, status, export_included) VALUES (${video}, 1, 'done', true) RETURNING id`
  ;[{ id: autoClip }] = await sql`INSERT INTO clips (video_id, start_ms, end_ms, title, ai_edit_job_id) VALUES (${video}, 40000, 70000, 'AI pick', ${run.id}) RETURNING id`
})

after(async () => {
  if (!HAS_ALL) return
  const sql = (await import('@/lib/db')).default
  for (const id of ids) {
    await sql`DELETE FROM jobs WHERE payload->>'user_id' = ${id} OR payload->>'video_id' IN (SELECT id::text FROM videos WHERE user_id = ${id})
      OR payload->>'clip_id' IN (SELECT c.id::text FROM clips c JOIN videos v ON v.id = c.video_id WHERE v.user_id = ${id})`.catch(() => {})
    await sql`DELETE FROM admin_plan_grants WHERE user_id = ${id}`
    await sql`DELETE FROM users WHERE id = ${id}`
  }
  await sql.end({ timeout: 2 })
})

async function answer(res: Response, schema: { parse: (x: unknown) => unknown }, status = 200) {
  const b = await res.json()
  assert.equal(res.status, status, JSON.stringify(b))
  schema.parse(b)
  return b
}

/** Fails a job the test queued before any worker can make anything of it (or waits for the worker to fail it) */
async function failJob(where: { type: 'render' | 'ai_edit'; key: string; value: string }) {
  const sql = (await import('@/lib/db')).default
  for (let i = 0; i < 90; i++) {
    const rows = await sql`UPDATE jobs SET status = 'failed', error = 'app-clips-test', updated_at = now()
      WHERE type = ${where.type} AND payload->>${where.key} = ${where.value} AND status IN ('queued', 'failed') RETURNING id`
    const left = await sql`SELECT 1 FROM jobs WHERE type = ${where.type} AND payload->>${where.key} = ${where.value} AND status = 'processing'`
    if (rows.length && !left.length) return
    await new Promise(r => setTimeout(r, 1000))
  }
  throw new Error('the job never ended')
}

test('the clip page: detail, rename, heart; another account’s clip is not found', live, async () => {
  const { CONTRACT, AppError } = await import('./contract')
  const one = await import('@/app/api/app/v1/clips/[clipId]/route')
  const d = await answer(await one.GET(req('GET', `clips/${clip}`, tA), params({ clipId: clip })), CONTRACT['clips/[clipId]'].GET)
  assert.equal(d.clip.title, 'The best bit')
  assert.equal(d.clip.durationMs, 30000)
  assert.equal(d.clip.exported, false)
  // (not exported: the moment in the video itself)
  assert.equal(d.clip.play.kind, 'source')
  assert.equal(d.clip.play.fromMs, 1000)
  assert.equal(d.clip.exportPrice, null, 'credits are off on QA')

  const renamed = await answer(await one.PATCH(req('PATCH', `clips/${clip}`, tA, { title: '  New   name ' }), params({ clipId: clip })), CONTRACT['clips/[clipId]'].PATCH)
  assert.equal(renamed.clip.title, 'New name')
  const hearted = await answer(await one.PATCH(req('PATCH', `clips/${clip}`, tA, { favorite: true }), params({ clipId: clip })), CONTRACT['clips/[clipId]'].PATCH)
  assert.equal(hearted.clip.favorite, true)
  await answer(await one.PATCH(req('PATCH', `clips/${clip}`, tA, { title: 'x'.repeat(81) }), params({ clipId: clip })), AppError, 400)

  await answer(await one.GET(req('GET', `clips/${clip}`, tB), params({ clipId: clip })), AppError, 404)
  await answer(await one.PATCH(req('PATCH', `clips/${clip}`, tB, { title: 'mine now' }), params({ clipId: clip })), AppError, 404)
  await answer(await one.GET(req('GET', 'clips/not-a-uuid', tA), params({ clipId: 'not-a-uuid' })), AppError, 404)
})

test('download: refused before an export, a 5-minute named link after', live, async () => {
  const sql = (await import('@/lib/db')).default
  const { CONTRACT, AppError } = await import('./contract')
  const dl = (await import('@/app/api/app/v1/clips/[clipId]/download/route')).GET
  const no = await answer(await dl(req('GET', `clips/${clip}/download`, tA), params({ clipId: clip })), AppError, 409)
  assert.equal(no.code, 'not_exported')
  await sql`UPDATE clips SET status = 'done', output_storage_path = ${`exports/${alice}/app-clips-test.mp4`} WHERE id = ${clip}`
  const ok = await answer(await dl(req('GET', `clips/${clip}/download`, tA), params({ clipId: clip })), CONTRACT['clips/[clipId]/download'].GET)
  assert.equal(ok.fileName, 'New name.mp4')
  assert.match(ok.url, /X-Amz-Expires=300/)
  assert.match(decodeURIComponent(ok.url), /attachment; filename="New name.mp4"/)
  await answer(await dl(req('GET', `clips/${clip}/download`, tB), params({ clipId: clip })), AppError, 404)
  // (the Clips tab: every clip of the account, never another's)
  const all = (await import('@/app/api/app/v1/clips/route')).GET
  const mineAll = await answer(await all(req('GET', 'clips', tA)), CONTRACT.clips.GET)
  assert.ok(mineAll.clips.some((c: { id: string }) => c.id === clip))
  const bobs = await answer(await all(req('GET', 'clips', tB)), CONTRACT.clips.GET)
  assert.equal(bobs.clips.length, 0)
  // (exported: the board and the page play the file itself)
  const list = await (await import('@/app/api/app/v1/videos/[videoId]/clips/route')).GET(req('GET', `videos/${video}/clips`, tA), params({ videoId: video }))
  const { clips } = await answer(list, CONTRACT['videos/[videoId]/clips'].GET)
  const mine = clips.find((c: { id: string }) => c.id === clip)
  assert.ok(mine.videoUrl)
  const detail = await answer(await (await import('@/app/api/app/v1/clips/[clipId]/route')).GET(req('GET', `clips/${clip}`, tA), params({ clipId: clip })), CONTRACT['clips/[clipId]'].GET)
  assert.equal(detail.clip.play.kind, 'export')
  await sql`UPDATE clips SET status = 'draft', output_storage_path = NULL WHERE id = ${clip}`
})

test('Make my clips: state, nothing to confirm or stop, a video still processing is refused, another account’s is not found', live, async () => {
  const sql = (await import('@/lib/db')).default
  const { CONTRACT, AppError } = await import('./contract')
  const mc = await import('@/app/api/app/v1/videos/[videoId]/make-clips/route')
  const confirm = (await import('@/app/api/app/v1/videos/[videoId]/make-clips/confirm/route')).POST
  const st = await answer(await mc.GET(req('GET', `videos/${video}/make-clips`, tA), params({ videoId: video })), CONTRACT['videos/[videoId]/make-clips'].GET)
  assert.equal(st.job.status, 'done', 'the run made in before()')
  assert.equal(st.maxClips, 10)
  assert.equal(st.price, null)
  await answer(await confirm(req('POST', `videos/${video}/make-clips/confirm`, tA, {}), params({ videoId: video })), AppError, 409)
  await answer(await mc.DELETE(req('DELETE', `videos/${video}/make-clips`, tA), params({ videoId: video })), AppError, 409)
  await answer(await mc.POST(req('POST', `videos/${video}/make-clips`, tA, { count: 0 }), params({ videoId: video })), AppError, 400)
  await answer(await mc.GET(req('GET', `videos/${bobVideo}/make-clips`, tA), params({ videoId: bobVideo })), AppError, 404)
  await answer(await mc.POST(req('POST', `videos/${bobVideo}/make-clips`, tA, { count: 3 }), params({ videoId: bobVideo })), AppError, 404)
  const [still] = await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${alice}, 'upload', 'Still reading', 'transcribing') RETURNING id`
  const busy = await answer(await mc.POST(req('POST', `videos/${still.id}/make-clips`, tA, { count: 3 }), params({ videoId: still.id })), AppError, 409)
  assert.match(busy.error, /still processing/)
})

test('export: another account’s clip is not found; stopping when nothing exports changes nothing', live, async () => {
  const { CONTRACT, AppError } = await import('./contract')
  const ex = (await import('@/app/api/app/v1/clips/[clipId]/export/route')).POST
  const stop = (await import('@/app/api/app/v1/clips/[clipId]/export/cancel/route')).POST
  await answer(await ex(req('POST', `clips/${clip}/export`, tB, {}), params({ clipId: clip })), AppError, 404)
  const s = await answer(await stop(req('POST', `clips/${clip}/export/cancel`, tA, {}), params({ clipId: clip })), CONTRACT['clips/[clipId]/export/cancel'].POST)
  assert.equal(s.clip.status, 'draft')
})

test('credits on: the export price shows (a Make my clips clip’s first export free); a failed export gives its credit back', live, async () => {
  const sql = (await import('@/lib/db')).default
  const { CONTRACT } = await import('./contract')
  const { balance, sweep } = await import('@/server/services/credits')
  const was = process.env.CREDITS_MODE
  process.env.CREDITS_MODE = 'on'
  try {
    const one = (await import('@/app/api/app/v1/clips/[clipId]/route')).GET
    const d = await answer(await one(req('GET', `clips/${clip}`, tA), params({ clipId: clip })), CONTRACT['clips/[clipId]'].GET)
    assert.deepEqual(d.clip.exportPrice, { credits: 1, free: false, tooLong: false })
    const auto = await answer(await one(req('GET', `clips/${autoClip}`, tA), params({ clipId: autoClip })), CONTRACT['clips/[clipId]'].GET)
    assert.deepEqual(auto.clip.exportPrice, { credits: 0, free: true, tooLong: false })

    const before = (await balance(alice)).balance
    const ex = (await import('@/app/api/app/v1/clips/[clipId]/export/route')).POST
    const started = await answer(await ex(req('POST', `clips/${clip}/export`, tA, {}), params({ clipId: clip })), CONTRACT['clips/[clipId]/export'].POST)
    assert.equal(started.clip.status, 'rendering')
    assert.ok(started.clip.exportJob)
    assert.equal((await balance(alice)).balance, before - 1, 'one credit held while it exports')
    await failJob({ type: 'render', key: 'clip_id', value: clip })
    await sql`UPDATE clips SET status = 'draft' WHERE id = ${clip}`
    await sweep(alice)
    assert.equal((await balance(alice)).balance, before, 'the failed export gave its credit back')
    const after = await answer(await one(req('GET', `clips/${clip}`, tA), params({ clipId: clip })), CONTRACT['clips/[clipId]'].GET)
    assert.ok(after.clip.exportError)
  } finally {
    if (was === undefined) delete process.env.CREDITS_MODE; else process.env.CREDITS_MODE = was
  }
})

test('credits on: Make my clips shows its price, charges per clip, and a failed run gives them all back', live, async () => {
  const sql = (await import('@/lib/db')).default
  const { CONTRACT } = await import('./contract')
  const { balance, sweep } = await import('@/server/services/credits')
  const was = process.env.CREDITS_MODE
  process.env.CREDITS_MODE = 'on'
  try {
    const mc = await import('@/app/api/app/v1/videos/[videoId]/make-clips/route')
    const st = await answer(await mc.GET(req('GET', `videos/${video}/make-clips`, tA), params({ videoId: video })), CONTRACT['videos/[videoId]/make-clips'].GET)
    assert.ok(st.price)
    assert.equal(st.price.clipCredits, 7)
    const before = (await balance(alice)).balance
    const r = await answer(await mc.POST(req('POST', `videos/${video}/make-clips`, tA, { count: 3, search: 'new' }), params({ videoId: video })), CONTRACT['videos/[videoId]/make-clips'].POST)
    assert.equal(r.clipCount, 3)
    assert.equal(r.credits, 21)
    assert.equal((await balance(alice)).balance, before - 21)
    // (the run's job fails before anything is made; the run says so as the worker would)
    await failJob({ type: 'ai_edit', key: 'ai_edit_job_id', value: r.jobId })
    await sql`UPDATE ai_edit_jobs SET status = 'failed', error = 'app-clips-test' WHERE id = ${r.jobId}`
    await sweep(alice)
    assert.equal((await balance(alice)).balance, before, 'all 21 came back')
  } finally {
    if (was === undefined) delete process.env.CREDITS_MODE; else process.env.CREDITS_MODE = was
  }
})

test('finished work: an export that finished shows in the website’s words, with the clip to open', live, async () => {
  const sql = (await import('@/lib/db')).default
  const { CONTRACT } = await import('./contract')
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('render', ${sql.json({ clip_id: clip, user_id: alice, app_clips_test: true })}, 'done')`
  const a = await answer(await (await import('@/app/api/app/v1/activity/route')).GET(req('GET', 'activity', tA)), CONTRACT.activity.GET)
  const ex = a.items.find((i: { kind: string; clipId: string | null }) => i.kind === 'export' && i.clipId === clip)
  assert.ok(ex, JSON.stringify(a.items))
  assert.equal(ex.ok, true)
  assert.equal(ex.title, 'Your reel is ready')
  const b = await answer(await (await import('@/app/api/app/v1/activity/route')).GET(req('GET', 'activity', tB)), CONTRACT.activity.GET)
  assert.ok(!b.items.some((i: { clipId: string | null }) => i.clipId === clip), 'never another account’s')
})

test('Make my clips: the choices listed are the ones a run takes, and a plain request stays as before', live, async () => {
  const { CONTRACT } = await import('./contract')
  const sql = (await import('@/lib/db')).default
  const mc = await import('@/app/api/app/v1/videos/[videoId]/make-clips/route')
  const choices = (await import('@/app/api/app/v1/videos/[videoId]/make-clips/choices/route')).GET
  const [small] = await sql`INSERT INTO videos (user_id, source_type, title, status, duration_ms, storage_path)
    VALUES (${alice}, 'upload', 'Looks', 'ready', 600000, ${`raw/${alice}/app-looks-none.mp4`}) RETURNING id`
  const at = params({ videoId: small.id as string })
  const made = async (body: Record<string, unknown>) => {
    await answer(await mc.POST(req('POST', `videos/${small.id}/make-clips`, tA, { count: 1, pay: true, ...body }), at), CONTRACT['videos/[videoId]/make-clips'].POST)
    const [j] = await sql`SELECT id, payload FROM jobs WHERE type = 'ai_edit' AND payload->>'video_id' = ${small.id} ORDER BY created_at DESC LIMIT 1`
    await answer(await mc.DELETE(req('DELETE', `videos/${small.id}/make-clips`, tA), at), CONTRACT['videos/[videoId]/make-clips'].DELETE)
    return j.payload as Record<string, any>
  }
  const c = await answer(await choices(req('GET', `videos/${small.id}/make-clips/choices`, tA), at), CONTRACT['videos/[videoId]/make-clips/choices'].GET)
  assert.ok(c.captionStyles.length > 50 && c.titleStyles.length > 5 && c.titleFonts.length > 5)
  const look = c.captionStyles[1], title = c.titleStyles[2], font = c.titleFonts[1]
  const p = await made({ captionStyle: look.id, titleStyle: title.id, titleFont: font, brandKit: 'none', brolls: 'stock', splitsAnyway: true })
  assert.equal(p.caption_style.template, look.id)
  assert.equal(p.caption_style.highlight_color, look.highlight.toLowerCase())
  assert.equal(p.title_style, title.id)
  assert.equal(p.title_font, font)
  assert.equal(p.brand_kit, 'none')
  assert.deepEqual([p.add_broll, p.broll_ai, p.splits_anyway], [true, false, true])
  // store app 1.0 sends none of them
  const old = await made({ splitsAnyway: false })
  assert.deepEqual([old.caption_style, old.title_style, old.title_font, old.brand_kit, old.add_broll], [null, null, null, 'default', false])
  // AI B-rolls only for who may have them, whatever the phone asks
  const was = [process.env.NEXT_PUBLIC_AI_BROLL, process.env.AI_BROLL_USERS]
  process.env.NEXT_PUBLIC_AI_BROLL = 'on'; process.env.AI_BROLL_USERS = 'someone-else@example.com'
  try {
    assert.equal((await made({ brolls: 'ai', brollAmount: 'more' })).broll_ai, false)
    process.env.AI_BROLL_USERS = alice
    const ai = await made({ brolls: 'ai', brollAmount: 'more' })
    assert.deepEqual([ai.broll_ai, ai.broll_amount], [true, 'more'])
  } finally {
    for (const [i, k] of ['NEXT_PUBLIC_AI_BROLL', 'AI_BROLL_USERS'].entries()) if (was[i] === undefined) delete process.env[k]; else process.env[k] = was[i]
  }
})

test('the brand kit that goes on when none is chosen: the default, else their own newest, never a shared one', async () => {
  const { kitUsed } = await import('./makeChoices')
  const k = (id: string, is_default = false, shared_by?: string) => ({ id, shared_by, data: { is_default } })
  assert.equal(kitUsed([k('a'), k('b', true), k('c')])?.id, 'b')
  assert.equal(kitUsed([k('a'), k('c'), k('s', false, 'Bob')])?.id, 'c')
  assert.equal(kitUsed([k('s', false, 'Bob')]), undefined)
})

test('by hand: rename a video, cut a clip, delete several; another account’s among them and nothing goes', live, async () => {
  const sql = (await import('@/lib/db')).default
  const { CONTRACT, AppError } = await import('./contract')
  const V = await import('@/app/api/app/v1/videos/[videoId]/route'), C = await import('@/app/api/app/v1/videos/[videoId]/clips/route')
  const delClips = (await import('@/app/api/app/v1/clips/delete/route')).POST, delVideos = (await import('@/app/api/app/v1/videos/delete/route')).POST
  const play = (await import('@/app/api/app/v1/videos/[videoId]/play/route')).GET
  const mk = async (who: string) => (await sql`INSERT INTO videos (user_id, source_type, title, status, duration_ms, storage_path) VALUES (${who}, 'upload', 'Hand', 'ready', 60000, ${`raw/${who}/hand-${crypto.randomUUID()}.mp4`}) RETURNING id`)[0].id as string
  const mine = await mk(alice), mine2 = await mk(alice), his = await mk(bob)
  const at = (id: string) => params({ videoId: id })
  const r = await answer(await V.PATCH(req('PATCH', `videos/${mine}`, tA, { title: '  New name ' }), at(mine)), CONTRACT['videos/[videoId]'].PATCH)
  assert.equal(r.video.title, 'New name')
  await answer(await V.PATCH(req('PATCH', `videos/${mine}`, tA, { title: '  ' }), at(mine)), AppError, 400)
  assert.match((await answer(await play(req('GET', `videos/${mine}/play`, tA), at(mine)), CONTRACT['videos/[videoId]/play'].GET)).url, /hand-/)
  const cut = async (b: object, status = 200) => answer(await C.POST(req('POST', `videos/${mine}/clips`, tA, b), at(mine)), status === 200 ? CONTRACT['videos/[videoId]/clips'].POST : AppError, status)
  const a = (await cut({ startMs: 1000, endMs: 9000, title: 'Mine' })).clip, b = (await cut({ startMs: 20000, endMs: 30000 })).clip
  assert.deepEqual([a.title, a.durationMs, a.auto, b.title], ['Mine', 8000, false, null])
  for (const bad of [{ startMs: 5000, endMs: 5000 }, { startMs: 0, endMs: 400_000 }, { startMs: 55_000, endMs: 90_000 }, { startMs: -1, endMs: 5000 }, { startMs: 60_000, endMs: 61_000 }, { startMs: 3e9, endMs: 3e9 + 5000 }]) await cut(bad, 400)
  const odd = (await cut({ startMs: 1000, endMs: 9000, title: 'A\u0000B' })).clip
  assert.equal(odd.title, 'AB')
  // (being worked on: its credits would be kept for nothing)
  const work = await sql`INSERT INTO ai_edit_jobs (video_id, clip_count, status) VALUES (${mine2}, 2, 'running') RETURNING id`
  assert.equal((await answer(await delVideos(req('POST', 'videos/delete', tA, { ids: [mine, mine2] })), AppError, 409)).code, 'busy')
  await sql`UPDATE ai_edit_jobs SET status = 'confirm' WHERE id = ${work[0].id}`
  await answer(await delVideos(req('POST', 'videos/delete', tA, { ids: [mine2] })), AppError, 409)
  await sql`UPDATE ai_edit_jobs SET status = 'done' WHERE id = ${work[0].id}`
  // (an export that starts while the delete is on its way)
  let go = () => {}
  const starting = sql.begin(async tx => { await tx`UPDATE clips SET status = 'rendering' WHERE id = ${odd.id}`; await new Promise<void>(r => { go = r }) })
  await new Promise(r => setTimeout(r, 200))
  const late = delVideos(req('POST', 'videos/delete', tA, { ids: [mine] }))
  await new Promise(r => setTimeout(r, 400)); go(); await starting
  assert.equal((await late).status, 409)
  // (Make my clips, the same: it holds the video)
  let made = () => {}
  const run = sql.begin(async tx => { await tx`SELECT 1 FROM videos WHERE id = ${mine2} FOR UPDATE`; await tx`INSERT INTO ai_edit_jobs (video_id, clip_count, status) VALUES (${mine2}, 2, 'queued')`; await new Promise<void>(r => { made = r }) })
  await new Promise(r => setTimeout(r, 200))
  const lateToo = delVideos(req('POST', 'videos/delete', tA, { ids: [mine2] }))
  await new Promise(r => setTimeout(r, 400)); made(); await run
  assert.equal((await lateToo).status, 409)
  await sql`UPDATE ai_edit_jobs SET status = 'done' WHERE video_id = ${mine2}`
  await answer(await delVideos(req('POST', 'videos/delete', tA, { ids: [mine, mine2] })), AppError, 409)
  await answer(await delClips(req('POST', 'clips/delete', tA, { ids: [odd.id] })), AppError, 409)
  await sql`UPDATE clips SET status = 'draft' WHERE id = ${odd.id}`
  const hisClip = (await sql`INSERT INTO clips (video_id, start_ms, end_ms) VALUES (${his}, 0, 5000) RETURNING id`)[0].id as string
  const there = async (ids: string[]) => Number((await sql`SELECT count(*) AS n FROM clips WHERE id = ANY(${ids})`)[0].n)
  await answer(await delClips(req('POST', 'clips/delete', tA, { ids: [a.id, hisClip] })), AppError, 404)
  assert.equal(await there([a.id, hisClip]), 2)
  assert.equal((await answer(await delClips(req('POST', 'clips/delete', tA, { ids: [a.id, b.id, a.id] })), CONTRACT['clips/delete'].POST)).deleted, 2)
  assert.equal(await there([a.id, b.id, hisClip]), 1)
  await answer(await delVideos(req('POST', 'videos/delete', tA, { ids: [mine, his] })), AppError, 404)
  assert.equal((await answer(await delVideos(req('POST', 'videos/delete', tA, { ids: [mine, mine2] })), CONTRACT['videos/delete'].POST)).deleted, 2)
  assert.equal(Number((await sql`SELECT count(*) AS n FROM videos WHERE id = ANY(${[mine, mine2, his]})`)[0].n), 1)
})
