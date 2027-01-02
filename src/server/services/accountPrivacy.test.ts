import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { aboutIt, makeTables } from './forgetTables'
import { startFakeR2, useLocalTestSettings, type FakeR2 } from './reelTestStorage'

// Nothing of a person stays when their account is deleted (plan task 2.12). Needs a local Postgres, storage pretended.
const opts = { skip: /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') ? false : 'needs a local DATABASE_URL' }

/** Tables that name a person, a video or a clip and do NOT go by a foreign key: how each is dealt with. A new one fails the test below */
const BY_HAND: Record<string, string> = {
  account_feedback: 'deleted', admin_plan_grants: 'deleted', auth_events: 'deleted by email', jobs: 'deleted by what is in its payload', push_sent: 'deleted',
  subscriptions: 'deleted', suggestion_events: 'deleted', verification_otps: 'deleted by email',
  account_records: 'kept: ids only, the proof that it was deleted (records.ts)', deleted_accounts: 'kept: a code made from the email, no email (deletedAccounts.ts)',
  admin_storage_users: 'deleted (forget.ts)', client_errors: 'deleted (forget.ts)', copy_pieces: 'deleted (forget.ts)', device_results: 'deleted (forget.ts)',
  device_shadow: 'deleted (forget.ts)', job_events: 'deleted (forget.ts)', subedit_shadow: 'deleted (forget.ts)', waitlist: 'deleted by email (forget.ts)',
  job_costs: 'kept for the books: the person and the video cleared (forget.ts)', ai_usage: 'kept for the books: the person and the video cleared (forget.ts)',
  payments: 'kept: tax records, 8 years (account.ts KEPT_UNLINKED)', cover_events: 'kept: which cover designs are picked; its clip is cleared with the clip (ON DELETE SET NULL)',
  reference_transcripts: 'the company’s own example videos, no account’s',
}
/** Columns naming someone in a table that goes with an account: another person's row can name this one. Each: how it is dealt with */
const IN_OTHERS: Record<string, string> = {
  'admin_log.target': 'cleared (forget.ts)', 'admin_log.target_user_id': 'cleared (forget.ts)', 'brand_kit_invites.email': 'the invitation is deleted (forget.ts)',
  'agency_requests.email': 'the asker’s own', 'users.email': 'their own',
  'admin_log.admin_email': 'an admin of Shortcut, on what they did', 'admin_user_notes.author_email': 'an admin of Shortcut, on a note of theirs',
}
/** First folder of every file name made on the server → how it goes with the account */
const FOLDERS: Record<string, string> = {
  raw: 'by user', overlays: 'by user', brand: 'by user', avatars: 'by user', audio: 'by user', 'template-reels': 'by user', pro_edit_refs: 'by user', pro_edit_clips: 'by user',
  'broll-ai': 'by user (worker)', pro_edit_songs: 'by user (talkSong.ts)', pro_edits: 'by edit (proEditFiles.ts)', pro_edit_kept: 'by edit',
  clips: 'by clip', subedit: 'by clip', thumbs: 'by clip', 'thumb-photos': 'by clip', device: 'not in storage: names inside a reading on the computer',
}

let sql: typeof import('@/lib/db').default, r2: FakeR2
before(async () => {
  if (opts.skip) return
  r2 = await startFakeR2(); useLocalTestSettings(r2); sql = (await import('@/lib/db')).default
})
after(async () => { if (opts.skip) return; await sql.end({ timeout: 5 }); await r2.close() })

test('every table that names a person, a video or a clip goes with the account, or is on the list above', opts, async () => {
  const { KEPT_UNLINKED } = await import('./account')
  // (gone with the row it points at, or deleted by purgeAccount, which goes through everything that points at users)
  const rows = await sql<{ t: string }[]>`
    WITH RECURSIVE linked(t) AS (
      SELECT 'users'::regclass::oid UNION SELECT c.conrelid FROM pg_constraint c JOIN linked l ON c.confrelid = l.t WHERE c.contype = 'f'
        AND (c.confdeltype = 'c' OR c.confrelid = 'users'::regclass AND NOT c.conrelid::regclass::text = ANY(${[...KEPT_UNLINKED]})))
    SELECT DISTINCT k.relname AS t FROM pg_attribute a JOIN pg_class k ON k.oid = a.attrelid JOIN pg_namespace n ON n.oid = k.relnamespace
    WHERE n.nspname = 'public' AND k.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND k.oid NOT IN (SELECT t FROM linked)
      AND (a.attname ~ '(^|_)(user_id|video_id|clip_id|email|owner|ip|payload)$')`
  assert.deepEqual(rows.map(r => r.t).filter(t => !BY_HAND[t]), [], 'delete it in purgeAccount (account.ts), or write here why it stays')
})

test('a column naming someone in a table that goes with ANOTHER account is dealt with too, or is on the list above', opts, async () => {
  const rows = await sql<{ c: string }[]>`
    SELECT k.relname || '.' || a.attname AS c FROM pg_attribute a JOIN pg_class k ON k.oid = a.attrelid JOIN pg_namespace n ON n.oid = k.relnamespace
    WHERE n.nspname = 'public' AND k.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND a.attname ~ '(^target$|(^|_)email$|._user_id$)'
      AND EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = k.oid AND c.contype = 'f' OR k.relname = 'users')
      AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = k.oid AND c.contype = 'f' AND a.attnum = ANY(c.conkey)) ORDER BY 1`
  assert.deepEqual(rows.map(r => r.c).filter(c => !IN_OTHERS[c]), [], 'clear it in forget.ts, or write here why it stays')
})

test('every folder the server puts files in goes with the account', () => {
  const made = new Set<string>()
  for (const dir of ['src/server', 'src/lib', 'src/modules', 'src/app/api']) {
    for (const f of readdirSync(join(process.cwd(), dir), { recursive: true }) as string[]) {
      if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue
      for (const m of readFileSync(join(process.cwd(), dir, f), 'utf8').matchAll(/`([a-z][a-z_-]*)\/\$\{/g)) made.add(m[1])
    }
  }
  assert.deepEqual([...made].filter(f => !FOLDERS[f]), [], 'delete it in purgeAccount (account.ts), and list it here')
})

test('an account with everything in it: no row and no file names it afterwards; another account keeps its own', opts, async () => {
  const { purgeAccount } = await import('./account'), { deleteNoted } = await import('./fileDeletions')
  await (await import('./accountDeletion')).ensureDeletionSchema()
  await (await import('./deviceReading')).ensureRequests()
  await (await import('@/modules/auth/limits')).ensureLimitsSchema()
  await makeTables(sql)
  const full = async () => {
    const email = `Gone-${randomUUID()}@example.test`.toLowerCase()
    const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${email}, 'creator') RETURNING id`
    const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, status, storage_path) VALUES (${u.id}, 'upload', 'ready', ${`raw/${u.id}/v.mp4`}) RETURNING id`
    const [c] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, start_ms, end_ms, output_storage_path) VALUES (${v.id}, 0, 1000, 'x') RETURNING id`
    await sql`UPDATE clips SET output_storage_path = ${`clips/${c.id}/output.mp4`} WHERE id = ${c.id}`
    const read = `subedit/device-readings/${randomUUID()}.json`
    await sql`INSERT INTO device_readings (video_id, start_ms, end_ms, status, cast_key) VALUES (${v.id}, 0, 1000, 'done', ${read})`
    for (const p of [{ user_id: u.id }, { video_id: v.id }, { clip_id: c.id }]) await sql`INSERT INTO jobs (type, payload, status) VALUES ('render', ${sql.json(p)}, 'done')`
    await sql`INSERT INTO account_feedback (user_id, email, kind, body) VALUES (${u.id}, ${email}, 'restore', 'please')`
    await sql`INSERT INTO auth_events (kind, email, ip) VALUES ('code', ${email}, '203.0.113.5')`
    await aboutIt(sql, { u: u.id, v: v.id, c: c.id, email })
    const files = [`raw/${u.id}/v.mp4`, `raw/${u.id}/unfinished.mp4`, `brand/${u.id}/logo.png`, `brand/${u.id}/fonts/f`, `overlays/${u.id}/p.png`, `avatars/${u.id}/me.jpg`,
      `clips/${c.id}/output.mp4`, `clips/${c.id}/clean/r1.m4a`, `subedit/${c.id}/cast.json`, `subedit/${c.id}/shadow-1.json`, read]
    files.forEach(f => r2.put(f))
    return { u: u.id, v: v.id, c: c.id, email, files }
  }
  const a = await full(), b = await full()
  const left = (x: typeof a) => x.files.filter(f => r2.files.has(f))
  const named = async (x: typeof a) => {
    const tables = (await sql<{ t: string }[]>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('account_records', 'file_deletions')`).map(r => r.t)
    const found: string[] = []
    for (const t of tables) if ((await sql`SELECT 1 FROM ${sql(t)} x WHERE x::text ~ ${[x.u, x.v, x.c, x.email].join('|')} LIMIT 1`).length) found.push(t)
    return found
  }
  assert.ok((await named(a)).length >= 17)
  // (b has a's shared logo on a clip: it stays, or b's next export comes without it)
  const logo = `brand/${a.u}/shared.png`
  r2.put(logo)
  await sql`INSERT INTO overlays (clip_id, type, storage_path, start_ms, end_ms) VALUES (${b.c}, 'image', ${logo}, 0, 1000)`
  // (another one, moved into a frame in the editor: named in the frame alone)
  const framed = `brand/${a.u}/framed.png`
  r2.put(framed)
  const [seg] = await sql`INSERT INTO segments (clip_id, start_ms, end_ms, layout, sort_order, frame) VALUES (${b.c}, 0, 1000, 'vertical', 0, ${sql.json({ items: [{ kind: 'photo', image_path: framed }] })}) RETURNING id`
  await purgeAccount(a.u); await deleteNoted()
  assert.ok(r2.files.has(logo))
  assert.ok(r2.files.has(framed))
  await sql`DELETE FROM overlays WHERE storage_path = ${logo}`; await sql`DELETE FROM segments WHERE id = ${seg.id}`
  assert.deepEqual([left(a), await named(a)], [[], []])
  assert.equal(left(b).length, b.files.length)
  assert.ok((await named(b)).length >= 17)
  // One clip, then one video, deleted by themselves: their readings and sound go too
  const { deleteClips } = await import('./clips'), { deleteVideos } = await import('./videos')
  await deleteClips(b.u, [b.c]); await deleteNoted()
  assert.deepEqual(left(b).filter(f => f.includes(b.c)), [])
  const d = await full()
  await deleteVideos(d.u, [d.v]); await deleteNoted()
  assert.deepEqual(left(d).filter(f => /^(clips|subedit)\//.test(f)), [])
  await purgeAccount(b.u); await purgeAccount(d.u)
})
