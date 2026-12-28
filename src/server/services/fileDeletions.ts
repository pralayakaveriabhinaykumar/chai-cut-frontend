import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'

/**
 * Stored files that must go: written down in the same transaction that deletes the rows naming them, and struck off only once storage says they are
 * gone. So a file is never lost sight of when storage is down, and a row that could not be deleted keeps its files.
 * The website tries at once, then every 10 minutes (instrumentation.ts).
 *   key ends with "/": a folder, listed when its turn comes (what a worker was still writing when the video was deleted). In pro_edits/<edit>/ the
 *   part of the reel opened in the editor stays: that is a video of its own (proEditFiles.ts); with "*" at the end it goes too (a closed account).
 */
let ready: Promise<unknown> | null = null
export function ensureFileDeletions(): Promise<unknown> {
  ready ??= sql`CREATE TABLE IF NOT EXISTS file_deletions (key TEXT PRIMARY KEY, due_at TIMESTAMPTZ NOT NULL DEFAULT now())`.catch(e => { ready = null; throw e })
  return ready
}

/** Written down inside `tx`; ensureFileDeletions first. later: hours from now */
export async function noteFiles(tx: typeof sql, keys: string[], later = 0): Promise<void> {
  const all = [...new Set(keys)].filter(Boolean)
  for (let i = 0; i < all.length; i += 1000) {
    await tx`INSERT INTO file_deletions (key, due_at) SELECT k, now() + make_interval(hours => ${later}) FROM unnest(${all.slice(i, i + 1000)}::text[]) k
      ON CONFLICT (key) DO UPDATE SET due_at = least(file_deletions.due_at, EXCLUDED.due_at)`
  }
}

/** → the ones that are still there */
async function remove(keys: string[]): Promise<string[]> {
  const left: string[] = []
  for (let i = 0; i < keys.length; i += 1000) {
    const some = keys.slice(i, i + 1000)
    try {
      const said = await r2.send(new DeleteObjectsCommand({ Bucket: R2_BUCKET, Delete: { Objects: some.map(Key => ({ Key })), Quiet: true } }))
      left.push(...(said.Errors ?? []).flatMap(e => e.Key ?? []))
    } catch (e) { left.push(...some); console.warn('[files] not deleted, tried again later:', e instanceof Error ? e.message : e) }
  }
  return left
}
async function inFolder(folder: string): Promise<string[]> {
  const whole = folder.endsWith('*'), prefix = whole ? folder.slice(0, -1) : folder, keys: string[] = []
  for (let token: string | undefined, more = true; more;) {
    const page = await r2.send(new ListObjectsV2Command({ Bucket: R2_BUCKET, Prefix: prefix, ContinuationToken: token }))
    for (const o of page.Contents ?? []) if (o.Key && (whole || !o.Key.startsWith(`${prefix}edit/`))) keys.push(o.Key)
    token = page.NextContinuationToken; more = !!page.IsTruncated && !!token
  }
  // (its cut pieces, a file beside it)
  const edit = /^pro_edits\/([^/]+)\/$/.exec(prefix)?.[1]
  return edit ? [...keys, `pro_edit_kept/${edit}.tar`] : keys
}
const FOLDER = /\/\*?$/

/** Deletes what was written down: these keys now, or (none given) all whose turn it is. → how many are still there */
export async function deleteNoted(only?: string[]): Promise<number> {
  await ensureFileDeletions()
  let left = 0
  for (let last = ''; ;) {
    const due = (only
      ? await sql<{ key: string }[]>`SELECT key FROM file_deletions WHERE key = ANY(${only}) AND key > ${last} AND due_at <= now() ORDER BY key LIMIT 1000`
      : await sql<{ key: string }[]>`SELECT key FROM file_deletions WHERE due_at <= now() AND key > ${last} ORDER BY key LIMIT 1000`).map(r => r.key)
    if (!due.length) return left
    last = due[due.length - 1]
    const still = new Set(await remove(due.filter(k => !FOLDER.test(k))))
    for (const f of due.filter(k => FOLDER.test(k))) try { if ((await remove(await inFolder(f))).length) still.add(f) } catch (e) { still.add(f); console.warn('[files] a folder not listed, tried again later:', e instanceof Error ? e.message : e) }
    await sql`DELETE FROM file_deletions WHERE key = ANY(${due.filter(k => !still.has(k))})`
    left += still.size
  }
}

/** Rows deleted and their files written down, all or nothing; done again when the database stopped it for another (a deadlock) */
export async function withFiles<T>(keys: string[], rows: (tx: typeof sql) => Promise<T>, later: string[] = []): Promise<T> {
  await ensureFileDeletions()
  for (let tries = 4; ;) try {
    return await sql.begin(async t => {
      const tx = t as unknown as typeof sql, done = await rows(tx)
      await noteFiles(tx, keys); await noteFiles(tx, later, 3)
      return done
    }) as T
  } catch (e) { if ((e as { code?: string })?.code !== '40P01' || !--tries) throw e }
}

/** Once per copy of the site (instrumentation.ts) */
export function startFileSweep(): void {
  const run = () => { deleteNoted().catch(e => console.warn('[files] sweep failed:', e instanceof Error ? e.message : e)) }
  setTimeout(run, 90_000).unref?.()
  setInterval(run, 10 * 60_000).unref?.()
}
