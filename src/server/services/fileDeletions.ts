import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'

/**
 * Stored files that must go: written down in the same transaction that deletes the rows naming them, and struck off only once storage says they are
 * gone. So a file is never lost sight of when storage is down, and a row that could not be deleted keeps its files.
 * The website tries at once, then every 10 minutes (startFileSweep).
 *   A name that a row uses (again) is struck off and its file left alone: a stock clip or library sound has one name per creator.
 *   Ends with "/": a folder, listed only when it is deleted, and once more some hours later for what a worker or an upload under way still
 *   put there. In pro_edits/<edit>/ the part of the reel opened in the editor stays (a video of its own, proEditFiles.ts); with "*" after
 *   it, it goes too (a closed account); with "-", the finished reel stays as well.
 */
export const makeTable = (db: typeof sql): Promise<unknown> => db.begin(async tx => {
  // (IF NOT EXISTS alone fails when several copies of the site make it at one moment)
  await tx`SELECT pg_advisory_xact_lock(hashtext('make file_deletions'))`
  await tx`CREATE TABLE IF NOT EXISTS file_deletions (key TEXT PRIMARY KEY, noted_at TIMESTAMPTZ NOT NULL DEFAULT now(), due_at TIMESTAMPTZ NOT NULL DEFAULT now(), looked BOOLEAN NOT NULL DEFAULT false)`
})
let ready: Promise<unknown> | null = null
export function ensureFileDeletions(): Promise<unknown> {
  ready ??= makeTable(sql).catch(e => { ready = null; throw e })
  return ready
}

/** Written down inside `tx`; ensureFileDeletions first */
async function noteFiles(tx: typeof sql, keys: string[]): Promise<void> {
  const all = [...new Set(keys)].filter(Boolean)
  for (let i = 0; i < all.length; i += 1000) {
    await tx`INSERT INTO file_deletions (key) SELECT unnest(${all.slice(i, i + 1000)}::text[])
      ON CONFLICT (key) DO UPDATE SET noted_at = now(), due_at = now(), looked = false`
  }
}

/** Storage, for one round: each call given up after a while, and none made any more once several failed (it is down: the rest waits for the next round) */
function storage() {
  let failed = 0
  const call = async <T>(cmd: unknown): Promise<T> => {
    if (failed >= 5) throw new Error('storage is down')
    try { return await r2.send(cmd as never, { abortSignal: AbortSignal.timeout(20_000) }) as T }
    catch (e) {
      if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return {} as T
      if (++failed <= 5) console.warn('[files] storage failed, tried again later:', e instanceof Error ? e.message : e)
      throw e
    }
  }
  return {
    /** → the ones that are still there */
    async remove(keys: string[]): Promise<string[]> {
      const left: string[] = []
      for (let i = 0; i < keys.length; i += 1000) {
        const some = keys.slice(i, i + 1000)
        try {
          const said = await call<{ Errors?: { Key?: string }[] }>(new DeleteObjectsCommand({ Bucket: R2_BUCKET, Delete: { Objects: some.map(Key => ({ Key })), Quiet: true } }))
          left.push(...(said.Errors ?? []).flatMap(e => e.Key ?? []))
        } catch { left.push(...some) }
      }
      return left
    },
    async list(prefix: string): Promise<string[]> {
      const keys: string[] = []
      for (let token: string | undefined, more = true; more;) {
        const page = await call<{ Contents?: { Key?: string }[]; NextContinuationToken?: string; IsTruncated?: boolean }>(new ListObjectsV2Command({ Bucket: R2_BUCKET, Prefix: prefix, ContinuationToken: token }))
        for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key)
        token = page.NextContinuationToken; more = !!page.IsTruncated && !!token
      }
      return keys
    },
    async savedAt(Key: string): Promise<Date | undefined> { return (await call<{ LastModified?: Date }>(new HeadObjectCommand({ Bucket: R2_BUCKET, Key }))).LastModified },
  }
}
type Storage = ReturnType<typeof storage>

/**
 * What these clips keep in folders of their own, besides their covers (thumbnails.ts) and their export: who is in them (the faces and
 * bodies Sub-edit read) and their cleaned sound. Read before the rows go: a phone's or computer's reading is named after its own row
 */
export async function clipFolders(clipIds: string[], videoIds: string[] = []): Promise<string[]> {
  const [has] = await sql<{ t: string | null }[]>`SELECT to_regclass('device_readings')::text AS t`
  const read = has?.t ? await sql<{ k: string }[]>`SELECT cast_key AS k FROM device_readings WHERE cast_key IS NOT NULL AND video_id = ANY(${videoIds})` : []
  return [...clipIds.flatMap(id => [`subedit/${id}/`, `clips/${id}/clean/`]), ...read.map(r => r.k)]
}

const FOLDER = /\/[*-]?$/
/** clipFolders: two to look into for every clip, so left to the sweep, not waited for by the person deleting */
const LATER = /^(subedit\/[^/]+|clips\/[^/]+\/clean)\/$/
const FINISHED = /^pro_edits\/[^/]+\/(final\.mp4|frames\.png|elements\.json)$/, EDITOR = /^pro_edits\/[^/]+\/edit\//
async function inFolder(io: Storage, folder: string): Promise<string[]> {
  const prefix = folder.replace(/[*-]$/, ''), keys = await io.list(prefix)
  // (a shared kit's logo is on the clips of the people it was shared with: theirs to keep)
  if (prefix.startsWith('brand/') && keys.length) {
    const on = new Set((await sql<{ k: string }[]>`
      SELECT storage_path AS k FROM overlays WHERE storage_path = ANY(${keys}) UNION SELECT image_path FROM crop_boxes WHERE image_path = ANY(${keys})
      UNION SELECT k FROM segments s, unnest(${keys}::text[]) k WHERE s.frame IS NOT NULL AND strpos(s.frame::text, k) > 0`).map(r => r.k))
    return keys.filter(k => !on.has(k))
  }
  // (its cut pieces, a file beside it)
  const edit = /^pro_edits\/([^/]+)\/$/.exec(prefix)?.[1]
  return [...keys.filter(k => folder.endsWith('*') || !EDITOR.test(k) && !(folder.endsWith('-') && FINISHED.test(k))), ...edit ? [`pro_edit_kept/${edit}.tar`] : []]
}

/** Which of these names a row uses. (The other names deleted here have the id of what was deleted in them, or a random one) */
async function inUse(keys: string[]): Promise<Set<string>> {
  // (a video's other files are named after it: videos.ts proxyKeyFor, posterKeyFor)
  const bare = (k: string) => k.replace(/\.[^./]+$/, ''), of = (k: string) => k.replace(/(_audio\.flac|_reading\.json|_proxy\.mp4|_poster\.jpg)$/, '')
  const bases = [...new Set(keys.flatMap(k => [bare(k), of(k)]))]
  const videos = new Set((await sql<{ p: string }[]>`SELECT storage_path AS p FROM videos WHERE regexp_replace(storage_path, '\\.[^./]+$', '') = ANY(${bases})`).flatMap(r => [r.p, `${bare(r.p)}_audio.flac`, `${bare(r.p)}_reading.json`, `${bare(r.p)}_proxy.mp4`, `${bare(r.p)}_poster.jpg`]))
  const used = new Set(keys.filter(k => videos.has(k))), songs = keys.filter(k => k.startsWith('audio/'))
  if (songs.length) {
    for (const r of await sql<{ k: string }[]>`SELECT DISTINCT storage_path AS k FROM audio_tracks WHERE storage_path = ANY(${songs})`) used.add(r.k)
    // (a brand kit's music or sound logo)
    if ((await sql`SELECT to_regclass('brand_kits') AS t`)[0].t) for (const r of await sql<{ k: string }[]>`SELECT k FROM unnest(${songs}::text[]) k WHERE EXISTS (SELECT 1 FROM brand_kits b WHERE b.user_id::text = split_part(k, '/', 2) AND strpos(b.data::text, k) > 0)`) used.add(r.k)
  }
  return used
}
/** Names that a file can be given again: a stock clip's and a library sound's */
const AGAIN = /^raw\/[^/]+\/stock-|^audio\//

async function some<T>(all: T[], work: (x: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < all.length; i += 10) await Promise.all(all.slice(i, i + 10).map(work))
}

/** Deletes what was written down: these keys now, or (none given) all whose turn it is. → how many are still there */
export async function deleteNoted(only?: string[]): Promise<number> {
  await ensureFileDeletions()
  const io = storage(); let left = 0
  for (let last = ''; ;) {
    const [{ now }] = await sql<{ now: string }[]>`SELECT clock_timestamp()::text AS now`
    const due = await sql<{ key: string; noted_at: Date; looked: boolean }[]>`SELECT key, noted_at, looked FROM file_deletions WHERE due_at <= now() AND key > ${last} ${only ? sql`AND key = ANY(${only})` : sql``} ORDER BY key LIMIT 1000`
    if (!due.length) return left
    last = due[due.length - 1].key
    const files = due.filter(d => !FOLDER.test(d.key)), folders = due.filter(d => FOLDER.test(d.key)), keep = await inUse(files.map(d => d.key)), still = new Set<string>()
    // (put back, its row not written yet: newer than the note. Storage's times are whole seconds)
    if (!only) await some(files.filter(d => AGAIN.test(d.key) && !keep.has(d.key)), async d => {
      try { const at = await io.savedAt(d.key); if (at && at.getTime() > Math.floor(d.noted_at.getTime() / 1000) * 1000) keep.add(d.key) } catch { still.add(d.key) }
    })
    for (const k of await io.remove(files.map(d => d.key).filter(k => !keep.has(k) && !still.has(k)))) still.add(k)
    await some(folders, async d => { try { if ((await io.remove(await inFolder(io, d.key))).length) still.add(d.key) } catch { still.add(d.key) } })
    // (noted anew meanwhile: that note stays)
    const again = folders.filter(d => !d.looked && !d.key.endsWith('-') && !still.has(d.key)).map(d => d.key), done = due.map(d => d.key).filter(k => !still.has(k) && !again.includes(k))
    await sql`UPDATE file_deletions SET looked = true, due_at = now() + interval '3 hours' WHERE key = ANY(${again}) AND noted_at <= ${now}::text::timestamptz`
    await sql`DELETE FROM file_deletions WHERE key = ANY(${done}) AND noted_at <= ${now}::text::timestamptz`
    left += still.size
  }
}

/** Rows deleted and their files written down, all or nothing; done again when the database stopped it for another (a deadlock) */
export async function withFiles<T>(keys: string[], rows: (tx: typeof sql) => Promise<T>): Promise<T> {
  await ensureFileDeletions()
  for (let tries = 4; ;) try {
    return await sql.begin(async t => {
      const tx = t as unknown as typeof sql, done = await rows(tx)
      await noteFiles(tx, keys)
      return done
    }) as T
  } catch (e) { if ((e as { code?: string })?.code !== '40P01' || !--tries) throw e }
}
/** …and the files deleted at once (but LATER's), as far as storage goes along; never an error for the files */
export async function deleteWithFiles<T>(keys: string[], rows: (tx: typeof sql) => Promise<T>): Promise<T> {
  const done = await withFiles(keys, rows)
  await deleteNoted(keys.filter(k => !LATER.test(k))).catch(e => console.warn('[files] left for later:', e instanceof Error ? e.message : e))
  return done
}

/** FILE_SWEEP=on|off; not set: on in production, off on a computer (a local copy may point at the real database, with another storage: that one
 *  says yes to deleting a file it never had). The same as expiry.ts */
export function fileSweepOn(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.FILE_SWEEP?.trim().toLowerCase()
  return v === 'on' || v !== 'off' && env.NODE_ENV === 'production'
}
/** Once per copy of the site (instrumentation.ts) */
export function startFileSweep(): void {
  if (!fileSweepOn()) { console.log('[files] off (FILE_SWEEP): files left behind are not deleted here'); return }
  let busy = false
  const run = () => {
    if (busy) return
    busy = true
    deleteNoted().catch(e => console.warn('[files] sweep failed:', e instanceof Error ? e.message : e)).finally(() => { busy = false })
  }
  setTimeout(run, 90_000).unref?.()
  setInterval(run, 10 * 60_000).unref?.()
}
