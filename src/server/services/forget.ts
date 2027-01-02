import sql from '@/lib/db'
import { fileSweepOn, withFiles } from './fileDeletions'

/**
 * Rows about a person, a video or a clip in tables with no foreign key to it, so nothing goes by itself (found 2 Jan 2027: nine tables kept
 * them after an account was deleted). Several are made by the worker, on first use or not at all on a server: a table or column that is not
 * there is passed over. Everything here may run twice.
 *   forgetVideos, forgetClips   with the deletion of a video or clip, in its transaction
 *   unlinkCosts, forgetAccount
 *                              with the deletion of an account for good (account.ts purgeAccount), in its transaction
 *   sweepForgotten              every 6 hours: what a worker under way still wrote after the deletion, and what was left from before this was here
 */
type Db = typeof sql
type Cols = Map<string, Set<string>>

const TABLES = ['admin_log', 'admin_storage_users', 'ai_usage', 'brand_kit_invites', 'client_errors', 'copy_pieces', 'device_results', 'device_shadow',
  'job_costs', 'job_events', 'style_gaps', 'subedit_shadow', 'verification_token', 'verification_tokens', 'waitlist']

/** Which of these tables this server has, and their columns */
async function columns(db: Db): Promise<Cols> {
  const all: Cols = new Map()
  for (const r of await db<{ t: string; c: string }[]>`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY(${TABLES})`) {
    if (!all.has(r.t)) all.set(r.t, new Set())
    all.get(r.t)!.add(r.c)
  }
  return all
}
const has = (cols: Cols, table: string, ...names: string[]) => names.every(n => cols.get(table)?.has(n))

/** What is kept of a video besides its own rows: pieces of its editing copy, what the person's device read in it, the timing of its jobs */
export async function forgetVideos(tx: Db, videoIds: string[], cols?: Cols): Promise<void> {
  if (!videoIds.length) return
  cols ??= await columns(tx)
  for (const t of ['copy_pieces', 'device_results', 'device_shadow', 'job_events']) {
    if (has(cols, t, 'video_id')) await tx`DELETE FROM ${tx(t)} WHERE video_id = ANY(${videoIds}::uuid[])`
  }
}

/** …and of a clip: the two readings of who is in it, kept to be compared (their files are in clipFolders), the timing of jobs that name it alone, and
 *  crashes of its page sent by someone signed out (one sent by the person goes with their account) */
export async function forgetClips(tx: Db, clipIds: string[], cols?: Cols): Promise<void> {
  if (!clipIds.length) return
  cols ??= await columns(tx)
  if (has(cols, 'subedit_shadow', 'clip_id')) await tx`DELETE FROM subedit_shadow WHERE clip_id = ANY(${clipIds}::uuid[])`
  if (has(cols, 'job_events', 'video_id', 'meta')) await tx`DELETE FROM job_events WHERE video_id IS NULL AND meta->>'clip_id' = ANY(${clipIds}::text[])`
  if (has(cols, 'client_errors', 'user_id', 'clip_id')) await tx`DELETE FROM client_errors WHERE clip_id = ANY(${clipIds}::uuid[]) AND user_id IS NULL`
}

const PIECE = /_copy\/\d+_\d+_\d+\.mp4$/
/** The files of these videos' copy pieces, read before the rows go. (Not one that another video made from the same file has too) */
export async function pieceKeys(videoIds: string[]): Promise<string[]> {
  if (!videoIds.length || !has(await columns(sql), 'copy_pieces', 'video_id', 'r2_key')) return []
  const rows = await sql<{ k: string }[]>`
    SELECT DISTINCT p.r2_key AS k FROM copy_pieces p WHERE p.video_id = ANY(${videoIds}::uuid[]) AND p.r2_key IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM copy_pieces o JOIN videos v ON v.id = o.video_id WHERE o.r2_key = p.r2_key AND NOT (o.video_id = ANY(${videoIds}::uuid[])))`
  return rows.map(r => r.k).filter(k => PIECE.test(k))
}

export interface Leaving {
  userId: string; email: string
  /** All of the account's, also the ones it deleted before (account_records) */
  videoIds: string[]; clipIds: string[]
  /** Its jobs and Pro edits, just deleted */
  jobIds: string[]; editIds: string[]
}

/**
 * What the account cost us stays for the books (account.ts KEPT_UNLINKED), with nothing that says whose. Before the rows pointing at the user are
 * gone through: ai_usage's are found by the user's id. (job_id stays: a random number once the job is gone, and what keeps one job's cost from
 * being counted in both tables)
 */
export async function unlinkCosts(tx: Db, userId: string, videoIds: string[]): Promise<void> {
  const cols = await columns(tx)
  if (has(cols, 'job_costs', 'user_id', 'video_id')) await tx`UPDATE job_costs SET user_id = NULL, video_id = NULL WHERE user_id = ${userId}::uuid OR video_id = ANY(${videoIds}::uuid[])`
  if (has(cols, 'ai_usage', 'user_id', 'video_id')) await tx`UPDATE ai_usage SET user_id = NULL, video_id = NULL WHERE user_id = ${userId}::uuid`
}

/** Inside the deletion of an account, while its jobs are gone and its user row is not */
export async function forgetAccount(tx: Db, a: Leaving): Promise<void> {
  const cols = await columns(tx), email = a.email.toLowerCase().trim()
  await forgetVideos(tx, a.videoIds, cols)
  await forgetClips(tx, a.clipIds, cols)
  // (a job of a template names no video or clip, but is this account's)
  if (has(cols, 'job_events', 'job_id')) await tx`DELETE FROM job_events WHERE job_id = ANY(${a.jobIds}::uuid[])`
  // Crashes of its pages: what was on the page can be in the message
  if (has(cols, 'client_errors', 'user_id')) await tx`DELETE FROM client_errors WHERE user_id = ${a.userId}::uuid`
  // (the admin's count of each person's storage)
  if (has(cols, 'admin_storage_users', 'user_id')) await tx`DELETE FROM admin_storage_users WHERE user_id = ${a.userId}::uuid`
  // What an admin did with the account: that it was done, by whom and when stays; to whom, why and the details go
  if (has(cols, 'admin_log', 'target_user_id', 'target', 'reason', 'detail')) {
    await tx`UPDATE admin_log SET target_user_id = NULL, target = NULL, reason = NULL, detail = '{}'::jsonb WHERE target_user_id = ${a.userId}::uuid OR lower(btrim(target)) = ${email}`
  }
  // By email: the waiting list, someone's invitation to a brand kit, sign-in links
  for (const [t, c] of [['waitlist', 'email'], ['brand_kit_invites', 'email'], ['verification_token', 'identifier'], ['verification_tokens', 'identifier']]) {
    if (has(cols, t, c)) await tx`DELETE FROM ${tx(t)} WHERE lower(btrim(${tx(c)})) = ${email}`
  }
  // Effects we can't make yet, in the words of the prompts that asked for them (the worker's styleRefs.ts recordMisses): this account's asks go,
  // and the words with them when nobody else asked
  if (a.editIds.length && has(cols, 'style_gaps', 'key', 'sources')) {
    const mine = a.editIds.map(id => `prompt:${id}`)
    const cut = await tx<{ key: string }[]>`
      UPDATE style_gaps SET sources = (SELECT COALESCE(jsonb_agg(s), '[]'::jsonb) FROM jsonb_array_elements(sources) s WHERE NOT (s #>> '{}' = ANY(${mine}::text[])))
      WHERE jsonb_typeof(sources) = 'array' AND sources ?| ${mine}::text[] RETURNING key`
    if (cut.length) await tx`DELETE FROM style_gaps WHERE key = ANY(${cut.map(r => r.key)}::text[]) AND sources = '[]'::jsonb`
  }
}

/** What this account deleted before, as far back as it is written down (server/records.ts: a year) */
export async function deletedBefore(userId: string): Promise<{ videoIds: string[]; clipIds: string[] }> {
  const rows = await sql<{ what: string; id: string }[]>`SELECT DISTINCT what, unnest(ids) AS id FROM account_records WHERE user_id = ${userId} AND what IN ('videos_deleted', 'clips_deleted')`
  const of = (what: string) => rows.filter(r => r.what === what && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.id)).map(r => r.id)
  return { videoIds: of('videos_deleted'), clipIds: of('clips_deleted') }
}

/** A few thousand rows at a time, and so many times a round: a long history takes several rounds and never holds the database up */
const BATCH = 2000, ROUNDS = 50

/**
 * Rows about a user, video or clip that is not there any more. Only ones over a day old: a job still running, or a row written a moment before
 * what it is about, is left alone. An account that can still be restored has all its rows, so nothing of it is touched. → how many, by table
 */
export async function sweepForgotten({ batch = BATCH, rounds = ROUNDS } = {}): Promise<Record<string, number>> {
  const cols = await columns(sql), n: Record<string, number> = {}
  const old = (c: string) => sql`x.${sql(c)} < now() - interval '1 day'`
  const gone = (of: string, c: string) => sql`x.${sql(c)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${sql(of)} p WHERE p.id = x.${sql(c)})`
  const these = (t: string, where: ReturnType<typeof old>) => sql`ctid = ANY(ARRAY(SELECT x.ctid FROM ${sql(t)} x WHERE ${where} LIMIT ${batch}))`
  async function each(t: string, need: string[], some: () => PromiseLike<{ count: number | null }>) {
    if (!has(cols, t, ...need)) return
    for (let i = 0; i < rounds; i++) {
      const count = (await some()).count ?? 0
      if (count) n[t] = (n[t] ?? 0) + count
      if (count < batch) return
    }
  }
  await each('device_results', ['video_id', 'created_at'], () => sql`DELETE FROM device_results WHERE ${these('device_results', sql`${old('created_at')} AND ${gone('videos', 'video_id')}`)}`)
  await each('device_shadow', ['video_id', 'at'], () => sql`DELETE FROM device_shadow WHERE ${these('device_shadow', sql`${old('at')} AND ${gone('videos', 'video_id')}`)}`)
  await each('subedit_shadow', ['clip_id', 'created_at'], () => sql`DELETE FROM subedit_shadow WHERE ${these('subedit_shadow', sql`${old('created_at')} AND ${gone('clips', 'clip_id')}`)}`)
  await each('job_events', ['video_id', 'at', 'meta'], () => sql`DELETE FROM job_events WHERE ${these('job_events', sql`${old('at')} AND (${gone('videos', 'video_id')}
    OR x.video_id IS NULL AND x.meta->>'clip_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clips p WHERE p.id::text = x.meta->>'clip_id'))`)}`)
  await each('client_errors', ['user_id', 'clip_id', 'created_at'], () => sql`DELETE FROM client_errors WHERE ${these('client_errors', sql`${old('created_at')} AND (${gone('users', 'user_id')}
    OR x.user_id IS NULL AND ${gone('clips', 'clip_id')})`)}`)
  await each('admin_storage_users', ['user_id'], () => sql`DELETE FROM admin_storage_users WHERE ${these('admin_storage_users', gone('users', 'user_id'))}`)
  for (const [t, at] of [['job_costs', 'at'], ['ai_usage', 'created_at']]) {
    await each(t, ['user_id', 'video_id', at], () => sql`UPDATE ${sql(t)} SET user_id = NULL, video_id = NULL WHERE ${these(t, sql`${old(at)} AND (${gone('users', 'user_id')} OR x.user_id IS NULL AND ${gone('videos', 'video_id')})`)}`)
  }
  // (a piece's file is named only here: written down for deletion with its row)
  if (has(cols, 'copy_pieces', 'video_id', 'r2_key', 'created_at')) {
    for (let i = 0; i < rounds; i++) {
      const due = await sql<{ id: string; k: string | null; used: boolean }[]>`
        SELECT x.id, x.r2_key AS k, EXISTS (SELECT 1 FROM copy_pieces o JOIN videos v ON v.id = o.video_id WHERE o.r2_key = x.r2_key) AS used
        FROM copy_pieces x WHERE ${old('created_at')} AND ${gone('videos', 'video_id')} LIMIT ${batch}`
      if (due.length) await withFiles(due.flatMap(d => (d.k && PIECE.test(d.k) && !d.used ? [d.k] : [])), tx => tx`DELETE FROM copy_pieces WHERE id = ANY(${due.map(d => d.id)}::uuid[])`)
      if (due.length) n.copy_pieces = (n.copy_pieces ?? 0) + due.length
      if (due.length < batch) break
    }
  }
  return n
}

/** FORGET_SWEEP=on: the sweep runs. Not set: it does not, for its first round takes what years left behind, and nobody should be surprised by that.
 *  Deleting an account, a video or a clip clears its own rows either way */
export const forgetSweepOn = () => (process.env.FORGET_SWEEP ?? '').trim().toLowerCase() === 'on' && fileSweepOn()

/** Once per copy of the site (instrumentation.ts); one copy at a time sweeps, every 6 hours. On with FORGET_SWEEP=on, where files are deleted (FILE_SWEEP) */
export function startForgetSweep(): void {
  if (!forgetSweepOn()) return
  const run = async () => {
    await sql`CREATE TABLE IF NOT EXISTS app_flags (key TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now())`
    await sql`INSERT INTO app_flags (key, at) VALUES ('forget_sweep', now() - interval '1 day') ON CONFLICT (key) DO NOTHING`
    const [turn] = await sql`UPDATE app_flags SET at = now() WHERE key = 'forget_sweep' AND at < now() - interval '6 hours' RETURNING key`
    if (!turn) return
    const n = await sweepForgotten()
    if (Object.keys(n).length) console.log('[forget] rows of deleted accounts, videos and clips gone:', JSON.stringify(n))
  }
  const go = () => { run().catch(e => console.warn('[forget] sweep failed:', e instanceof Error ? e.message : e)) }
  setTimeout(go, 3 * 60_000).unref?.()
  setInterval(go, 60 * 60_000).unref?.()
}
