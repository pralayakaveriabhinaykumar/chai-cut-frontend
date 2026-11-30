'use client'

/**
 * Sends a crash shown on an error page to the server (api/client-errors → client_errors table and the logs), so
 * we can see why a page broke for someone (user, 2026-12-01). Once per error per page load; never throws; the
 * page's own message to the user doesn't wait for it. `place`: which error page; on the editor the clip too.
 * NEXT_PUBLIC_APP_VERSION: the code this tab is running (next.config.ts), to tell a tab left open from before an
 * update from the current code.
 */
const sentOnce = new Set<string>()

export function reportClientError(place: 'editor' | 'page' | 'global', error: Error & { digest?: string }, extra: { clipId?: string | null } = {}) {
  try {
    const key = `${place}|${error?.message}|${error?.digest ?? ''}`
    if (sentOnce.has(key)) return
    sentOnce.add(key)
    const body = JSON.stringify({
      place,
      message: String(error?.message || error || 'Unknown error').slice(0, 1_000),
      stack: typeof error?.stack === 'string' ? error.stack.slice(0, 8_000) : null,
      digest: error?.digest ?? null,
      path: typeof location !== 'undefined' ? location.pathname : null,
      clipId: extra.clipId ?? null,
      clientVersion: process.env.NEXT_PUBLIC_APP_VERSION ?? null,
    })
    // (keepalive: it still goes if the user leaves the page at once)
    void fetch('/api/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
  } catch {
    /* reporting must never add a second error */
  }
}
