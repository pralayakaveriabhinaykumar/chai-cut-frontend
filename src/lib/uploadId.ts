/**
 * Spec 015 T044: one id per upload, to follow it from the browser to the worker and Modal.
 * Made in the browser when the file is picked (newUploadId), sent with every ingest request as the
 * x-upload-id header, kept on the video row (videos.upload_id) and put in front of the worker's log
 * lines for that video's jobs as [u:<first 8>]. Browser and server both use this file (no server imports).
 *
 * An id that is missing or malformed is "none": logged as such, never an error.
 */
export const UPLOAD_ID_HEADER = 'x-upload-id'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function newUploadId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  // (an old browser without randomUUID: a v4 uuid from getRandomValues, else Math.random)
  const b = new Uint8Array(16)
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b)
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** The header to add to an ingest request: nothing without an id */
export function uploadIdHeaders(id: string | null | undefined): Record<string, string> {
  return id ? { [UPLOAD_ID_HEADER]: id } : {}
}

/** A header value as the server keeps it: a lower-case uuid, else null */
export function parseUploadId(v: string | null | undefined): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().toLowerCase()
  return UUID.test(s) ? s : null
}

/** "[u:0123abcd]" for log lines, "[u:none]" without an id */
export function uploadTag(id: string | null | undefined): string {
  return `[u:${id ? id.slice(0, 8) : 'none'}]`
}
