/**
 * "Use template" (spec 014): what a reel file may be, where it is stored, and the switch. Pure: no network, no database.
 * A reel is not one of the user's videos (FR-03): its own folder template-reels/<user id>/, never counted in storage, quota or
 * reading credits. The worker checks size and length again on the real file.
 */
import { UPLOAD_VIDEO_EXTENSIONS, notAVideoMessage } from './shared/constants'

/** FR-02: up to 200 MB and 3 minutes */
export const REEL_MAX_BYTES = 200 * 1024 * 1024
export const REEL_MAX_MS = 180_000

/** Behind a switch (FR-14): on only for REEL_TEMPLATES=on, anything else is off */
export function reelTemplatesOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.REEL_TEMPLATES === 'on'
}

/** null = fine; else the message for the person, saying what to do. duration_ms unknown = fine (the worker checks) */
export function checkReelFile(f: { name: string; size: number; type?: string; duration_ms?: number }): string | null {
  if (!f.name || !(f.size > 0)) return 'That file is empty. Please pick the reel\'s video file again.'
  const ext = f.name.includes('.') ? '.' + (f.name.split('.').pop() ?? '').toLowerCase() : ''
  const video = UPLOAD_VIDEO_EXTENSIONS.includes(ext) || (typeof f.type === 'string' && f.type.toLowerCase().startsWith('video/'))
  if (!video) return notAVideoMessage(f.name) ?? `“${f.name}” isn't a video. Please pick the reel's video file (an MP4 or MOV).`
  if (f.size > REEL_MAX_BYTES) return 'This reel is over 200 MB. Please pick a smaller file, or save the reel again at a lower quality.'
  if (typeof f.duration_ms === 'number' && f.duration_ms > REEL_MAX_MS) return 'This reel is longer than 3 minutes. Please pick a reel of up to 3 minutes.'
  return null
}

/** Where reels are stored, each user in their own folder under it. Not templates/: the Templates tool's icons are there
 *  (templateAssets.ts), and the reel cleaner deletes what it finds in this folder */
export const REEL_FOLDER = 'template-reels/'

/** Where a new reel is stored: the user's own reel folder */
export function reelUploadKey(userId: string, ext: string, now: number, rand: string): string {
  return `${REEL_FOLDER}${userId}/${now}-${rand}${ext}`
}

export const isReelKey = (key: string) => key.startsWith(REEL_FOLDER)

/** The later parts of an upload may only be for one of this user's own videos or reels */
export function ownsUploadKey(userId: string, key: unknown): boolean {
  return typeof key === 'string' && !key.includes('..') && (key.startsWith(`raw/${userId}/`) || key.startsWith(`${REEL_FOLDER}${userId}/`))
}
