/**
 * crypto.randomUUID only exists on secure pages (https, or localhost). Opened over a plain http address — a phone
 * testing the dev server at the laptop's IP (user 2026-12-26), or an older browser — it's missing, and every place
 * that names a new caption, text, frame or template with it threw ("The editor couldn't open" on Templates). This
 * fills it in from crypto.getRandomValues (which works everywhere) as a standard version-4 UUID. Real https
 * browsers keep their own.
 */
if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID !== 'function'
  && typeof globalThis.crypto.getRandomValues === 'function') {
  const c = globalThis.crypto
  ;(c as Crypto & { randomUUID: () => `${string}-${string}-${string}-${string}-${string}` }).randomUUID = () => {
    const b = c.getRandomValues(new Uint8Array(16))
    b[6] = (b[6] & 0x0f) | 0x40   // version 4
    b[8] = (b[8] & 0x3f) | 0x80   // variant 10
    const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`
  }
}
export {}
