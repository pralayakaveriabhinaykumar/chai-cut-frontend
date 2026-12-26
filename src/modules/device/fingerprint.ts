/**
 * Spec 015 stage 4 (T065, plan D5): a file's fingerprint, made on the device at pick: SHA-256
 * (SubtleCrypto: no package) over the file's size, its first MB, its last MB and its length in ms.
 * Only 2 MB are read, so it is instant on any file. The same file uploaded again by the same account
 * can then reuse what was read for it (server/services/fingerprintReuse.ts); never across accounts,
 * and never for billing.
 */
import type { FingerprintData } from './types'

/** Bytes read from each end */
export const FINGERPRINT_PART = 1024 * 1024
export const FINGERPRINT_VERSION = 1

const u64 = (n: number) => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setBigUint64(0, BigInt(Math.max(0, Math.round(n))))
  return b
}

export async function fingerprintOf(file: Blob, durationMs: number): Promise<FingerprintData> {
  const size = file.size
  const first = new Uint8Array(await file.slice(0, Math.min(size, FINGERPRINT_PART)).arrayBuffer())
  const last = new Uint8Array(await file.slice(Math.max(0, size - FINGERPRINT_PART), size).arrayBuffer())
  const parts = [u64(size), first, last, u64(durationMs)]
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', all))
  return { hash: Array.from(digest, b => b.toString(16).padStart(2, '0')).join(''), size, duration_ms: Math.round(durationMs) }
}
