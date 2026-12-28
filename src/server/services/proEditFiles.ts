import { ListObjectsV2Command } from '@aws-sdk/client-s3'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'

/**
 * What Pro edit keeps in storage for its edits (the worker writes it), to go with a deleted video or account: pro_edits/<edit>/ (the reel,
 * what it was made from, the pictures its plan showed) and pro_edit_kept/<edit>.tar (its cut pieces). Their rows go by themselves: the
 * worker's footage_forget_video() and the foreign keys.
 */
const FINISHED = /^pro_edits\/[^/]+\/(final\.mp4|frames\.png|elements\.json)$/
/** The parts of the reel opened in the editor: a video of its own in their library (worker: pro_edit_clip.ts), which takes them with it when it is deleted */
const EDITOR = /^pro_edits\/[^/]+\/edit\//

async function under(prefix: string): Promise<string[]> {
  const keys: string[] = []
  for (let token: string | undefined, more = true; more;) {
    const page = await r2.send(new ListObjectsV2Command({ Bucket: R2_BUCKET, Prefix: prefix, ContinuationToken: token }))
    for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key)
    token = page.NextContinuationToken; more = !!page.IsTruncated && !!token
  }
  return keys
}

async function filesOf(edits: { id: string; whole: boolean }[], all = false): Promise<string[]> {
  const keys: string[] = []
  // (a few at a time; a folder that cannot be listed leaves the others)
  for (let i = 0; i < edits.length; i += 10) keys.push(...(await Promise.all(edits.slice(i, i + 10).map(async e => [`pro_edit_kept/${e.id}.tar`,
    ...(await under(`pro_edits/${e.id}/`).catch(err => { console.error('[pro edit] files not listed:', err instanceof Error ? err.message : err); return [] as string[] })).filter(k => all || !EDITOR.test(k) && (e.whole || !FINISHED.test(k)))]))).flat())
  return keys
}
const noTable = (e: unknown) => { if ((e as { code?: string })?.code === '42P01') return []; throw e }

/** For these videos about to be deleted. An edit that began with one of them goes whole, as its row does; one that only has it among
 *  its clips keeps the finished reel, and nothing else that was made from the video */
export async function proEditKeys(userId: string, videoIds: string[]): Promise<{ keys: string[]; /** Looked at again in some hours: an edit that was being made may still write there */ later: string[] }> {
  if (!videoIds.length) return { keys: [], later: [] }
  const rows = await sql<{ id: string; whole: boolean }[]>`
    SELECT id, video_id = ANY(${videoIds}::uuid[]) AS whole FROM pro_edit_jobs
    WHERE user_id = ${userId} AND (video_id = ANY(${videoIds}::uuid[]) OR to_jsonb(pro_edit_jobs)->'video_ids' ?| ${videoIds}::text[])`.catch(noTable)
  return { keys: await filesOf(rows as { id: string; whole: boolean }[]), later: rows.flatMap(r => r.whole ? [`pro_edits/${r.id}/`] : []) }
}

/** For an account about to be deleted: all of every edit of theirs */
export async function proEditKeysOf(userId: string): Promise<{ keys: string[]; later: string[] }> {
  const rows = await sql<{ id: string }[]>`SELECT id FROM pro_edit_jobs WHERE user_id = ${userId} OR video_id IN (SELECT id FROM videos WHERE user_id = ${userId})`.catch(noTable)
  return { keys: await filesOf(rows.map(r => ({ id: r.id as string, whole: true })), true), later: rows.flatMap(r => [`pro_edits/${r.id}/*`]) }
}
