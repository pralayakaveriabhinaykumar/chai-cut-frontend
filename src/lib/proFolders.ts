// A Pro edit is one folder on the dashboard: its clips are seen inside it (/dashboard/pro-edit/<id>). Shared by the
// server (services/proEditFolders.ts) and the dashboard. Nothing is moved: a folder is read from the edits' own lists of clips.

/** The folder of clips uploaded in Pro edit that no edit uses (never sent, or their edit is gone) */
export const UPLOADS_FOLDER = 'uploads'

export type FolderState = 'working' | 'asking' | 'ready' | 'failed' | 'uploads'
export interface ProFolder {
  /** The first edit's id, which is the chat's (/pro-edit/<id>), or UPLOADS_FOLDER */
  id: string
  name: string
  created_at: string
  state: FolderState
  /** Its clips, in the order they were sent */
  video_ids: string[]
  /** Deleting one of these deletes an edit too (pro_edit_jobs.video_id): the delete question says so */
  starts: string[]
}

/**
 * Whether a video is seen only inside its folder. `uploadedInProEdit` null: from before it was written down, so a guess
 * that can't lose anything: only one that an edit uses and that no clips were ever made from
 */
export function folderOnly(v: { uploadedInProEdit: boolean | null; clipCount: number }, inEdit: boolean): boolean {
  if (v.uploadedInProEdit != null) return v.uploadedInProEdit
  return inEdit && v.clipCount === 0
}

export const folderHref = (id: string, videoId?: string) => `/dashboard/pro-edit/${id}${videoId ? `?video=${encodeURIComponent(videoId)}` : ''}`

/** Where a video is seen when it isn't on the dashboard itself ("See why" on an alert) */
export const folderWith = (folders: ProFolder[], videoId: string) => folders.find(f => f.video_ids.includes(videoId)) ?? null
