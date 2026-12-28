import sql from '@/lib/db'
import { createLiveHub, listenUrl, startPgSource, type LiveHub } from './liveHub'
import { ensureLiveUpdatesTrigger } from './liveUpdatesSchema'

/**
 * This website copy's live-updates hub (spec 015 T071), made on the first stream asked for, and
 * only then: with LIVE_UPDATES unset (api/events answers 204 before this) no trigger is made and no
 * LISTEN connection is opened. When the trigger can't be made or the LISTEN connection can't start,
 * streams are refused (503: the tabs keep polling) and it is tried again a minute later.
 */
const RETRY_AFTER_MS = 60_000
const g = global as typeof globalThis & { _liveHub?: Promise<LiveHub | null>; _liveHubFailedAt?: number }

async function start(): Promise<LiveHub | null> {
  const url = listenUrl(process.env)
  if (!url) {
    console.warn('[live-updates] no direct database address to LISTEN on (DB_POOLER=on needs DATABASE_DIRECT_URL): streams refused')
    return null
  }
  if (!(await ensureLiveUpdatesTrigger(sql))) {
    console.warn('[live-updates] jobs table not as expected: no trigger made, streams refused')
    return null
  }
  const hub = createLiveHub({
    lookup: {
      byVideo: async id => (await sql<{ user_id: string | null }[]>`SELECT user_id FROM videos WHERE id = ${id}`)[0]?.user_id ?? null,
      byClip: async id => (await sql<{ user_id: string | null }[]>`SELECT v.user_id FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${id}`)[0]?.user_id ?? null,
    },
  })
  await startPgSource({ url, ssl: process.env.DB_SSL === 'off' ? false : 'require', onPayload: p => hub.deliver(p) })
  return hub
}

export function getLiveHub(): Promise<LiveHub | null> {
  if (g._liveHubFailedAt && Date.now() - g._liveHubFailedAt < RETRY_AFTER_MS) return Promise.resolve(null)
  g._liveHub ??= start().catch(e => {
    console.warn('[live-updates] could not start:', e instanceof Error ? e.message : String(e))
    return null
  }).then(hub => {
    if (!hub) { g._liveHub = undefined; g._liveHubFailedAt = Date.now() }
    return hub
  })
  return g._liveHub
}
