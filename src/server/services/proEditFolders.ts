import sql from '@/lib/db'
import { titleOf } from '@/app/pro-edit/message'
import { UPLOADS_FOLDER, folderOnly, type FolderState, type ProFolder } from '@/lib/proFolders'
import { proEditOn } from './proEdit'
import { mayProEdit } from './proEditAccess'
import { fail, sign } from './proEditChat'

/**
 * Pro edits as folders on the dashboard (owner, 2027-01-02: "10 videos all should be a single folder"). PRO_FOLDERS=on;
 * off: every clip is a card of its own, as before. Which videos were uploaded in Pro edit is written down either way
 * (videos.pro_edit_upload, storage.ts).
 */
export const proFoldersOn = () => proEditOn() && (process.env.PRO_FOLDERS ?? '').trim().toLowerCase() === 'on'
/** For this account: one without Pro edit (PRO_EDIT_USERS) has its clips as cards of their own, not behind a page it can't open */
export const proFoldersFor = async (userId: string) => proFoldersOn() && await mayProEdit(userId)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const none = (e: unknown) => { if ((e as { code?: string })?.code === '42P01') return []; throw e }

let ready: Promise<void> | null = null
/** The name given to a folder (its chat has the same one) */
export function ensureFolderSchema(): Promise<void> {
  ready ??= sql`ALTER TABLE pro_edit_jobs ADD COLUMN IF NOT EXISTS name TEXT`.then(() => {}, e => { ready = null; throw e })
  return ready
}

export interface ListedVideo { id: string; title?: string | null; clip_count: number; pro_edit_upload: boolean | null; created_at: string | Date }
interface Edit { root: string; id: string; video_id: string; video_ids: string[] | null; status: string; prompt: string | null; name: string | null; created_at: Date; asking: boolean }

/** The folders of the dashboard's videos, and which of them are seen only there */
export async function foldersOf(userId: string, videos: ListedVideo[]): Promise<{ folders: ProFolder[]; only: Set<string> }> {
  const edits = await editsOf(userId)
  const listed = new Map(videos.map(v => [v.id, v])), used = new Set<string>()
  const chats = new Map<string, Edit[]>()
  for (const e of edits) chats.set(e.root, [...chats.get(e.root) ?? [], e])
  const folders: ProFolder[] = []
  for (const [id, rows] of chats) {
    const first = rows.find(r => r.id === id)!
    const ids = [...new Set(rows.flatMap(r => r.video_ids?.length ? r.video_ids : [r.video_id]))].filter(v => listed.has(v))
    if (!ids.length) continue
    ids.forEach(v => used.add(v))
    folders.push({ id, name: first.name || titleOf(first.prompt ?? '') || listed.get(first.video_id)?.title?.trim() || 'Pro edit', created_at: new Date(first.created_at).toISOString(), state: stateOf(rows), video_ids: ids, starts: [...new Set(rows.map(r => r.video_id))] })
  }
  const only = new Set(videos.filter(v => folderOnly({ uploadedInProEdit: v.pro_edit_upload, clipCount: v.clip_count }, used.has(v.id))).map(v => v.id))
  const loose = videos.filter(v => only.has(v.id) && !used.has(v.id))
  if (loose.length) folders.push({ id: UPLOADS_FOLDER, name: 'Pro edit uploads', created_at: new Date(Math.max(...loose.map(v => +new Date(v.created_at)))).toISOString(), state: 'uploads', video_ids: loose.map(v => v.id), starts: [] })
  return { folders, only }
}

/** What the card says: the newest edit's work, or that there is a video to watch */
function stateOf(rows: Edit[]): FolderState {
  const last = rows[rows.length - 1]
  if (last.status === 'queued' || last.status === 'running') return last.asking ? 'asking' : 'working'
  return rows.some(r => r.status === 'done') ? 'ready' : 'failed'
}

async function editsOf(userId: string): Promise<Edit[]> {
  const rows = await ensureFolderSchema().then(() => sql<Edit[]>`
    WITH RECURSIVE thread AS (
      SELECT id AS root, id FROM pro_edit_jobs WHERE user_id = ${userId} AND parent_id IS NULL
      UNION ALL SELECT t.root, p.id FROM pro_edit_jobs p JOIN thread t ON p.parent_id = t.id
    )
    SELECT t.root, p.id, p.video_id, p.video_ids, p.status, p.prompt, p.name, p.created_at, false AS asking
    FROM thread t JOIN pro_edit_jobs p ON p.id = t.id ORDER BY p.created_at, p.id`).catch(none) as Edit[]
  // (edits from before their clips were written on them: the list is in their job)
  const older = rows.filter(r => !Array.isArray(r.video_ids)).map(r => r.id)
  if (older.length) {
    const jobs = await sql<{ id: string; ids: string[] | null }[]>`
      SELECT payload->>'pro_edit_job_id' AS id, payload->'video_ids' AS ids FROM jobs
      WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = ANY(${older}) ORDER BY created_at`
    const of = new Map(jobs.map(j => [j.id, j.ids]))
    for (const r of rows) if (!Array.isArray(r.video_ids)) r.video_ids = of.get(r.id) ?? null
  }
  // (a plan on the screen waits for their answer: the same test as the phone app's list)
  const going = rows.filter(r => r.id === r.root && (r.status === 'queued' || r.status === 'running')).map(r => r.id)
  if (going.length) {
    const asked = new Set((await sql<{ edit_id: string }[]>`SELECT edit_id FROM pro_edit_briefs WHERE edit_id = ANY(${going}) AND status NOT IN ('reading', 'answered')`.catch(none) as { edit_id: string }[]).map(b => b.edit_id))
    for (const r of rows) r.asking = asked.has(r.id)
  }
  return rows
}

/** The newest finished video of a folder */
export async function folderVideo(userId: string, id: string): Promise<{ video_url: string | null; wide: boolean }> {
  if (!UUID.test(id) || !await proFoldersFor(userId)) fail('Not found', 404)
  const rows = await sql<{ key: string | null; shape: string | null }[]>`
    WITH RECURSIVE thread AS (
      SELECT id FROM pro_edit_jobs WHERE id = ${id} AND user_id = ${userId} AND parent_id IS NULL
      UNION ALL SELECT p.id FROM pro_edit_jobs p JOIN thread t ON p.parent_id = t.id
    )
    SELECT p.result->>'final_key' AS key, p.result->>'shape' AS shape FROM thread t JOIN pro_edit_jobs p ON p.id = t.id
    ORDER BY (p.status = 'done' AND p.result->>'final_key' IS NOT NULL) DESC, p.created_at DESC LIMIT 1`
  if (!rows.length) fail('Not found', 404)
  return { video_url: await sign(rows[0].key), wide: rows[0].shape === 'wide' }
}

export async function renameFolder(userId: string, id: string, name: unknown): Promise<{ name: string }> {
  if (!UUID.test(id) || !await proFoldersFor(userId)) fail('Not found', 404)
  const said = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
  if (!said) fail('Write a name.', 400)
  await ensureFolderSchema()
  const [row] = await sql`UPDATE pro_edit_jobs SET name = ${said} WHERE id = ${id} AND user_id = ${userId} AND parent_id IS NULL RETURNING id`
  if (!row) fail('Not found', 404)
  return { name: said }
}
