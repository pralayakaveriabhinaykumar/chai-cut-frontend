/**
 * Spec 015 stage 3 (FR-05, T053): a tab closed mid-upload. The multipart upload is kept (not aborted)
 * and remembered in localStorage by the file's name, size and date; when the same file is picked
 * again, the upload carries on from the parts R2 already has (ListParts), into the same storage key.
 * So the video row made before the file was in (sound first, stage 2) and the Make my clips run
 * waiting for it (worker lib/clipsEarly.ts) are still the same: the early clips stay, and framing
 * goes on at ingest/complete.
 *
 * A browser can't read a file again after its tab closed without the user picking it, so "on return"
 * means: pick the same file; pendingUploads() names the files waiting for that.
 * Only used with NEXT_PUBLIC_CLIPS_BEFORE_UPLOAD=on (useVideoUpload). Pure apart from the injected
 * storage / sign / fetch, so it runs under Node in tests.
 */

export const RESUME_STORE_KEY = 'shortcut-upload-resume-v1'
/** R2 keeps an unfinished multipart upload for days; we stop offering it after this */
export const RESUME_MAX_AGE_MS = 3 * 24 * 3600_000

export interface SavedUpload { key: string; uploadId: string; partSize: number; name: string; size: number; savedAt: number }
export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

export const fileFingerprint = (f: { name: string; size: number; lastModified: number }) => `${f.name}|${f.size}|${f.lastModified}`

function readAll(store: KV): Record<string, SavedUpload> {
  try {
    const v = JSON.parse(store.getItem(RESUME_STORE_KEY) || '{}')
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, SavedUpload> : {}
  } catch { return {} }
}
function writeAll(store: KV, all: Record<string, SavedUpload>) {
  try { store.setItem(RESUME_STORE_KEY, JSON.stringify(all)) } catch { /* storage full or blocked: nothing to resume from */ }
}

export function rememberUpload(store: KV, file: File, mp: { key: string; uploadId: string }, partSize: number, now = Date.now()) {
  const all = readAll(store)
  // (old ones dropped on the way)
  for (const [k, v] of Object.entries(all)) if (!(now - v.savedAt < RESUME_MAX_AGE_MS)) delete all[k]
  all[fileFingerprint(file)] = { key: mp.key, uploadId: mp.uploadId, partSize, name: file.name, size: file.size, savedAt: now }
  writeAll(store, all)
}

export function savedUploadFor(store: KV, file: File, partSize: number, now = Date.now()): SavedUpload | null {
  const s = readAll(store)[fileFingerprint(file)]
  if (!s || typeof s.key !== 'string' || typeof s.uploadId !== 'string') return null
  if (s.partSize !== partSize || !(now - s.savedAt < RESUME_MAX_AGE_MS)) return null
  return s
}

export function forgetUpload(store: KV, file: File) {
  const all = readAll(store)
  const k = fileFingerprint(file)
  if (!(k in all)) return
  delete all[k]
  writeAll(store, all)
}

/** Unfinished uploads to finish by picking their file again (newest first) */
export function pendingUploads(store: KV, now = Date.now()): Array<{ name: string; size: number; key: string }> {
  return Object.values(readAll(store))
    .filter(s => now - s.savedAt < RESUME_MAX_AGE_MS)
    .sort((a, b) => b.savedAt - a.savedAt)
    .map(s => ({ name: s.name, size: s.size, key: s.key }))
}

/** One ListParts page: the parts R2 has (number → ETag), whether there are more, and where the next page starts */
export function parseListParts(xml: string): { parts: Map<number, string>; truncated: boolean; next: number | null } {
  const parts = new Map<number, string>()
  for (const m of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
    const n = Number(m[1].match(/<PartNumber>(\d+)<\/PartNumber>/)?.[1])
    const etag = m[1].match(/<ETag>([^<]+)<\/ETag>/)?.[1]
    if (Number.isInteger(n) && n > 0 && etag) parts.set(n, etag.replace(/&quot;/g, '"'))
  }
  const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(xml)
  const next = Number(xml.match(/<NextPartNumberMarker>(\d+)<\/NextPartNumberMarker>/)?.[1])
  return { parts, truncated, next: Number.isInteger(next) && next > 0 ? next : null }
}

/**
 * The saved upload of `file`, with the parts R2 already has filled in (the rest null: uploaded as
 * usual). Null when there is none, or it can't be read (expired, aborted): a fresh upload then.
 */
export async function resumeMultipart(o: {
  file: File; partSize: number; store: KV
  /** The site's signer (useVideoUpload's sign): { method: 'GET', key, uploadId } → { url } of ListParts */
  sign: (body: Record<string, unknown>) => Promise<{ url?: string }>
  fetch: (url: string) => Promise<{ ok: boolean; text(): Promise<string> }>
  now?: number
}): Promise<{ key: string; uploadId: string; etags: Array<string | null> } | null> {
  const saved = savedUploadFor(o.store, o.file, o.partSize, o.now)
  if (!saved) return null
  try {
    // (one page: up to 1000 parts = 8 GB at 8 MB a part. Parts past it are sent again, which R2 takes:
    // a part sent twice keeps the last one. The site's signer has no page marker, and a marker added
    // to a signed link would break its signature)
    const { url } = await o.sign({ method: 'GET', key: saved.key, uploadId: saved.uploadId })
    if (!url) throw new Error('no link')
    const res = await o.fetch(url)
    if (!res.ok) throw new Error('listing refused')
    const have = parseListParts(await res.text()).parts
    const count = Math.max(1, Math.ceil(o.file.size / o.partSize))
    // (a part is only kept at its full size: R2 lists the parts, and a part cut short by a closed tab never completed)
    const etags = Array.from({ length: count }, (_, i) => have.get(i + 1) ?? null)
    return { key: saved.key, uploadId: saved.uploadId, etags }
  } catch {
    forgetUpload(o.store, o.file)
    return null
  }
}
