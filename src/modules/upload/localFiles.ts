'use client'

import { useSyncExternalStore } from 'react'

/**
 * Spec 015 stage 3 (FR-05, T051/T052): the files this tab is uploading, kept in memory by their
 * storage key (the upload's R2 key = the video's storage_path), so the clip board can play clips
 * from the user's own file while it is still going up, and an Export pressed meanwhile starts by
 * itself when the upload is done (ingest/complete).
 *
 * Only filled with NEXT_PUBLIC_CLIPS_BEFORE_UPLOAD=on (useVideoUpload). Nothing here is saved: a
 * closed tab forgets it (the clips then play from the server once the upload is in).
 * The object URL is made only when a player asks for it, and let go when the file is forgotten.
 */

export interface LocalUpload {
  key: string
  file: File
  /** 0–100 */
  progress: number
  /** ingest/complete answered: the file is in */
  done: boolean
  /** The file can't be read any more (moved, renamed): play from the server instead */
  lost: boolean
}

type Entry = LocalUpload & { url: string | null; after: Array<() => void> }

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
/** Changes on every write: the snapshot useSyncExternalStore compares */
let version = 0
const snapshots = new Map<string, { v: number; s: LocalUpload | null }>()

type UrlApi = { createObjectURL(b: Blob): string; revokeObjectURL(u: string): void }
let urlApi: UrlApi = typeof URL !== 'undefined' ? URL : { createObjectURL: () => '', revokeObjectURL: () => {} }
/** (tests) */
export function setUrlApiForTests(api: UrlApi) { urlApi = api }

function changed() { version++; for (const l of listeners) l() }

export const clipsEarlyClientOn = (v: string | undefined = process.env.NEXT_PUBLIC_CLIPS_BEFORE_UPLOAD) => v === 'on'

/** This tab is uploading `file` to `key` */
export function registerLocalFile(key: string, file: File) {
  const old = entries.get(key)
  if (old?.file === file) return
  if (old?.url) urlApi.revokeObjectURL(old.url)
  entries.set(key, { key, file, progress: 0, done: false, lost: false, url: null, after: old?.after ?? [] })
  changed()
}

export function setUploadProgress(key: string, progress: number) {
  const e = entries.get(key)
  if (!e || e.done) return
  const p = Math.max(0, Math.min(100, Math.floor(progress)))
  if (p === e.progress) return
  e.progress = p
  changed()
}

/** The upload is in (ingest/complete answered): actions waiting for it run, once each */
export function markUploaded(key: string) {
  const e = entries.get(key)
  if (!e || e.done) return
  e.done = true
  e.progress = 100
  const run = e.after.splice(0)
  changed()
  for (const fn of run) { try { fn() } catch (err) { console.warn('[upload] an action waiting for the upload failed:', err) } }
}

/** The local file can't be played (moved or renamed mid-upload) */
export function markLocalFileLost(key: string) {
  const e = entries.get(key)
  if (!e || e.lost) return
  e.lost = true
  if (e.url) { urlApi.revokeObjectURL(e.url); e.url = null }
  changed()
}

/** Cancelled: the file, its URL and anything waiting for it go */
export function forgetLocalFile(key: string) {
  const e = entries.get(key)
  if (!e) return
  if (e.url) urlApi.revokeObjectURL(e.url)
  entries.delete(key)
  changed()
}

export function localUploadOf(key: string | null | undefined): LocalUpload | null {
  if (!key) return null
  const e = entries.get(key)
  return e ? { key: e.key, file: e.file, progress: e.progress, done: e.done, lost: e.lost } : null
}

/** The URL to play the local file from (made on first ask); null when there's none or it's lost */
export function localUrlOf(key: string | null | undefined): string | null {
  const e = key ? entries.get(key) : undefined
  if (!e || e.lost) return null
  e.url ??= urlApi.createObjectURL(e.file) || null
  return e.url
}

/**
 * Runs `fn` once this tab's upload of `key` is in: now if it already is, else on markUploaded.
 * Returns false (nothing queued) when this tab isn't uploading it. The returned cancel takes it back.
 */
export function whenUploaded(key: string | null | undefined, fn: () => void): { queued: boolean; cancel: () => void } {
  const e = key ? entries.get(key) : undefined
  if (!e) return { queued: false, cancel: () => {} }
  if (e.done) { fn(); return { queued: true, cancel: () => {} } }
  e.after.push(fn)
  return { queued: true, cancel: () => { const i = e.after.indexOf(fn); if (i >= 0) e.after.splice(i, 1) } }
}

export function subscribeLocalFiles(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

function snapshot(key: string | null | undefined): LocalUpload | null {
  if (!key) return null
  const s = snapshots.get(key)
  if (s && s.v === version) return s.s
  const next = localUploadOf(key)
  // (the same object while nothing changed for this key: React re-renders only on a real change)
  const same = s && JSON.stringify({ ...s.s, file: undefined }) === JSON.stringify({ ...next, file: undefined }) && s.s?.file === next?.file
  const out = same ? s!.s : next
  snapshots.set(key, { v: version, s: out })
  return out
}

/** This tab's upload of `key` (null: none here), re-rendering as it moves */
export function useLocalUpload(key: string | null | undefined): LocalUpload | null {
  return useSyncExternalStore(subscribeLocalFiles, () => snapshot(key), () => null)
}

/** (tests) */
export function resetLocalFilesForTests() {
  for (const e of entries.values()) if (e.url) urlApi.revokeObjectURL(e.url)
  entries.clear(); snapshots.clear(); changed()
}
