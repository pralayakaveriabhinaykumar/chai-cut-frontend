import sql from '@/lib/db'

/**
 * What Pro edit keeps in storage for its edits (the worker writes it), to go with a deleted video or account: pro_edits/<edit>/ (the reel,
 * what it was made from, the pictures its plan showed) and pro_edit_kept/<edit>.tar (its cut pieces: they go with the folder). Their rows go by themselves: the
 * worker's footage_forget_video() and the foreign keys. Folders, for fileDeletions.ts: listed when they are deleted.
 */
const filesOf = (edits: { id: string; end: string }[]) => edits.map(e => `pro_edits/${e.id}/${e.end}`)
const noTable = (e: unknown) => { if ((e as { code?: string })?.code === '42P01') return []; throw e }

/** For these videos about to be deleted. An edit that began with one of them goes whole, as its row does; one that only has it among
 *  its clips keeps the finished reel, and nothing else that was made from the video */
export async function proEditKeys(userId: string, videoIds: string[]): Promise<string[]> {
  if (!videoIds.length) return []
  const rows = await sql<{ id: string; whole: boolean }[]>`
    SELECT id, video_id = ANY(${videoIds}::uuid[]) AS whole FROM pro_edit_jobs
    WHERE user_id = ${userId} AND (video_id = ANY(${videoIds}::uuid[]) OR to_jsonb(pro_edit_jobs)->'video_ids' ?| ${videoIds}::text[])`.catch(noTable)
  return filesOf((rows as { id: string; whole: boolean }[]).map(r => ({ id: r.id, end: r.whole ? '' : '-' })))
}

/** For an account about to be deleted: all of every edit of theirs */
export async function proEditKeysOf(userId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`SELECT id FROM pro_edit_jobs WHERE user_id = ${userId} OR video_id IN (SELECT id FROM videos WHERE user_id = ${userId})`.catch(noTable)
  return filesOf(rows.map(r => ({ id: r.id as string, end: '*' })))
}
