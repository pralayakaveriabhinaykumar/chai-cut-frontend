'use client'

/**
 * Spec 015 stage 3 (T051–T053): what useVideoUpload does for clips before the upload ends, one call
 * per place in the hook so its own code barely changes. Every function does nothing unless
 * NEXT_PUBLIC_CLIPS_BEFORE_UPLOAD=on and the upload is a video (not editor B-roll).
 *
 * - the file goes in the tab's registry by its storage key (localFiles.ts): the clip board plays from it,
 *   and an Export pressed meanwhile runs when ingest/complete answers;
 * - the upload is remembered (resumeStore.ts): a closed tab resumes into the same key when the same
 *   file is picked again;
 * - leaving the page doesn't stop it (the clip board is another page of the same tab).
 */
import { clipsEarlyClientOn, forgetLocalFile, markUploaded, registerLocalFile, setUploadProgress } from './localFiles'
import { forgetUpload, rememberUpload, resumeMultipart, type KV } from './resumeStore'

export const earlyUploadOn = (asset: boolean, flag: string | undefined = process.env.NEXT_PUBLIC_CLIPS_BEFORE_UPLOAD) =>
  !asset && clipsEarlyClientOn(flag)

function store(): KV | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** A saved upload of this file to carry on (null: start a new one) */
export async function earlyResume(file: File, partSize: number, sign: (body: Record<string, unknown>) => Promise<{ url?: string }>) {
  const s = store()
  if (!s) return null
  return resumeMultipart({ file, partSize, store: s, sign, fetch: url => fetch(url) }).catch(() => null)
}

export function earlyStarted(file: File, mp: { key: string; uploadId: string }, partSize: number) {
  const s = store()
  if (s) rememberUpload(s, file, mp, partSize)
  registerLocalFile(mp.key, file)
}

export function earlyProgress(key: string, percent: number) {
  setUploadProgress(key, Math.min(99, percent))
}

export function earlyDone(file: File, key: string) {
  const s = store()
  if (s) forgetUpload(s, file)
  markUploaded(key)
}

export function earlyCancelled(file: File | null, key: string | null | undefined) {
  const s = store()
  if (s && file) forgetUpload(s, file)
  if (key) forgetLocalFile(key)
}
