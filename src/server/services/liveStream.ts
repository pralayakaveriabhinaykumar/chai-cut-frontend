import { HEARTBEAT_MS, sseFrame } from '@/lib/liveEvents'
import type { LiveHub } from './liveHub'

/**
 * GET /api/events (spec 015 T071): one server-sent event stream per tab of a signed-in person.
 * - LIVE_UPDATES unset: 204 at once (an EventSource then stops for good) and nothing else runs.
 * - Refused (signed out 401, too many tabs 429, not listening yet 503): the tab keeps polling.
 * - `hello` first, `ping` every 15 s (so a buffering proxy can't hold it quiet and the browser
 *   knows it's alive), `job` for each change of the person's own jobs.
 * - Ends by itself after MAX_LIFE_MS; the tab opens a new one, so a sign-out or a full copy is
 *   noticed and streams spread over copies again.
 */
export const MAX_LIFE_MS = 10 * 60_000
/** Told to the browser; the tab's own code decides when to reconnect (lib/useLiveUpdates.ts) */
const RETRY_MS = 30_000

export function makeEventsHandler(deps: {
  enabled: () => boolean
  userId: () => Promise<string | null>
  hub: () => Promise<LiveHub | null>
  heartbeatMs?: number
  maxLifeMs?: number
}) {
  const heartbeatMs = deps.heartbeatMs ?? HEARTBEAT_MS
  const maxLifeMs = deps.maxLifeMs ?? MAX_LIFE_MS
  const refuse = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })

  return async function GET(req: Request): Promise<Response> {
    if (!deps.enabled()) return refuse(204)
    const userId = await deps.userId()
    if (!userId) return refuse(401)
    const hub = await deps.hub().catch(() => null)
    if (!hub) return refuse(503)

    const enc = new TextEncoder()
    let finish: () => void = () => {}
    let opened: ReturnType<LiveHub['open']> | null = null
    const stream = new ReadableStream<Uint8Array>({
      start(ctl) {
        let done = false
        const write = (s: string) => { if (!done) ctl.enqueue(enc.encode(s)) }
        opened = hub.open(userId, write)
        if (typeof opened !== 'function') { done = true; ctl.close(); return }
        const close = opened
        const ping = setInterval(() => { try { write(sseFrame('ping', {})) } catch { finish() } }, heartbeatMs)
        const life = setTimeout(() => finish(), maxLifeMs)
        finish = () => {
          if (done) return
          done = true
          clearInterval(ping)
          clearTimeout(life)
          close()
          req.signal.removeEventListener('abort', finish)
          try { ctl.close() } catch { /* already closed */ }
        }
        req.signal.addEventListener('abort', finish)
        if (req.signal.aborted) { finish(); return }
        write(`retry: ${RETRY_MS}\n` + sseFrame('hello', {}))
      },
      cancel() { finish() },
    })
    if (opened === 'user_cap' || opened === 'full') return refuse(429)
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  }
}
