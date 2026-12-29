/**
 * Spec 015 T013b: the same file being uploaded in two tabs at once → only one tab runs the device tasks
 * (one sound copy, one sound PUT). The lock is on the file itself (name, size, last change), the same in
 * every tab of the browser.
 *
 * Web Locks (navigator.locks, every current browser) where there are; otherwise a lease in localStorage
 * that its tab renews while it runs, so a tab that closed without letting go frees it after LEASE_MS.
 * With neither (storage blocked), this tab runs: two tabs at once is rare, and a second sound PUT is
 * harmless (the server takes the first sound-done only).
 */

export interface LockEnv {
  locks?: { request(name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<unknown>): Promise<unknown> }
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
  now?: () => number
  /** This tab's name in the lease (random by default) */
  owner?: string
  /** How often the lease is renewed while held; 0 = never (tests) */
  renewMs?: number
}

/** A lease not renewed for this long belongs to a tab that is gone */
const LEASE_MS = 15_000
const RENEW_MS = 5_000
/** Time for another tab's write to land before the lease is read back (two tabs writing at once: the last wins) */
const SETTLE_MS = 50

export function deviceLockId(file: { name: string; size: number; lastModified?: number }): string {
  return `shortcut-device:${file.size}:${file.lastModified ?? 0}:${file.name}`
}

function realEnv(): LockEnv {
  const env: LockEnv = {}
  try {
    const n = typeof navigator !== 'undefined' ? (navigator as unknown as { locks?: LockEnv['locks'] }) : undefined
    if (n?.locks && typeof n.locks.request === 'function') env.locks = n.locks
  } catch { /* none */ }
  try { if (typeof localStorage !== 'undefined') env.storage = localStorage } catch { /* blocked */ }
  return env
}

/** Resolves with a release function when this tab holds the lock, null when another tab does */
export async function acquireDeviceLock(id: string, env: LockEnv = realEnv()): Promise<(() => void) | null> {
  if (env.locks) {
    try {
      return await new Promise<(() => void) | null>((resolve, reject) => {
        env.locks!.request(id, { ifAvailable: true }, lock => {
          if (!lock) { resolve(null); return Promise.resolve() }
          // Held until released: the callback's promise is what keeps it
          return new Promise<void>(release => resolve(() => release()))
        }).catch(reject)
      })
    } catch { /* Web Locks failed: try the lease */ }
  }
  if (env.storage) {
    try { return await leaseLock(id, env.storage, env) } catch { /* storage blocked */ }
  }
  return () => {}
}

async function leaseLock(id: string, storage: NonNullable<LockEnv['storage']>, env: LockEnv): Promise<(() => void) | null> {
  const key = `shortcut-device-lease:${id.replace(/^shortcut-device:/, '')}`
  const now = env.now ?? Date.now
  const owner = env.owner ?? Math.random().toString(36).slice(2)
  const read = (): { owner: string; until: number } | null => {
    try { const v = JSON.parse(storage.getItem(key) ?? 'null'); return v && typeof v.owner === 'string' ? v : null } catch { return null }
  }
  const held = read()
  if (held && held.owner !== owner && held.until > now()) return null
  storage.setItem(key, JSON.stringify({ owner, until: now() + LEASE_MS }))
  await new Promise(r => setTimeout(r, SETTLE_MS))
  if (read()?.owner !== owner) return null
  const renewMs = env.renewMs ?? RENEW_MS
  const timer = renewMs > 0
    ? setInterval(() => { try { if (read()?.owner === owner) storage.setItem(key, JSON.stringify({ owner, until: now() + LEASE_MS })) } catch { /* blocked */ } }, renewMs)
    : null
  let released = false
  return () => {
    if (released) return
    released = true
    if (timer) clearInterval(timer)
    try { if (read()?.owner === owner) storage.removeItem(key) } catch { /* blocked */ }
  }
}
