import postgres from 'postgres'
import { LIVE_CHANNEL, parseJobNotice, sseFrame, toLiveEvent } from '@/lib/liveEvents'

/**
 * Live updates (spec 015 T071): the open event streams of this website copy, and what feeds them.
 *
 * Every website copy keeps ONE extra database connection that LISTENs on `live_updates` (the jobs
 * trigger, liveUpdatesSchema.ts), so a job's change reaches the tabs on every copy, whichever copy
 * they are connected to. Each notice goes only to the tabs of the job's own account; the browser
 * gets ids + status + progress, never the account id.
 *
 * Caps: a few streams per account (one per tab) and a ceiling per copy; past them the stream is
 * refused and those tabs keep polling as before.
 */

type Send = (frame: string) => void
export type OwnerLookup = {
  byVideo: (videoId: string) => Promise<string | null>
  byClip: (clipId: string) => Promise<string | null>
}
export type OpenResult = (() => void) | 'user_cap' | 'full'
export type LiveHub = {
  /** A tab's stream; returns its close, or why it was refused */
  open: (userId: string, send: Send) => OpenResult
  /** One NOTIFY payload; never throws */
  deliver: (raw: string) => Promise<void>
  counts: () => { total: number; users: number }
}

export const MAX_STREAMS_PER_USER = 6
export const MAX_STREAMS_PER_COPY = 2000
/** Owners remembered (video / clip → account), so a job's many updates cost one lookup */
const OWNER_CACHE_MAX = 5000
const OWNER_CACHE_MS = 10 * 60_000

export function createLiveHub(opts: { lookup: OwnerLookup; maxPerUser?: number; maxTotal?: number }): LiveHub {
  const maxPerUser = opts.maxPerUser ?? MAX_STREAMS_PER_USER
  const maxTotal = opts.maxTotal ?? MAX_STREAMS_PER_COPY
  const tabs = new Map<string, Set<Send>>()
  let total = 0
  const owners = new Map<string, { user: string; at: number }>()

  const cached = (key: string) => {
    const hit = owners.get(key)
    if (!hit) return null
    if (Date.now() - hit.at > OWNER_CACHE_MS) { owners.delete(key); return null }
    return hit.user
  }
  const remember = (key: string, user: string) => {
    if (owners.size >= OWNER_CACHE_MAX) owners.delete(owners.keys().next().value as string)
    owners.set(key, { user, at: Date.now() })
  }
  async function ownerOf(kind: 'v' | 'c', id: string | null): Promise<string | null> {
    if (!id) return null
    const key = `${kind}:${id}`
    const hit = cached(key)
    if (hit) return hit
    try {
      const user = await (kind === 'v' ? opts.lookup.byVideo(id) : opts.lookup.byClip(id))
      if (user) remember(key, user)
      return user ?? null
    } catch {
      return null
    }
  }

  return {
    open(userId, send) {
      const mine = tabs.get(userId)
      if (mine && mine.size >= maxPerUser) return 'user_cap'
      if (total >= maxTotal) return 'full'
      const set = mine ?? new Set<Send>()
      // (the same function twice would be one entry: wrap it so each tab is its own)
      const entry: Send = f => send(f)
      set.add(entry)
      tabs.set(userId, set)
      total++
      let closed = false
      return () => {
        if (closed) return
        closed = true
        set.delete(entry)
        total--
        if (set.size === 0 && tabs.get(userId) === set) tabs.delete(userId)
      }
    },
    async deliver(raw) {
      try {
        if (total === 0) return
        const n = parseJobNotice(raw)
        if (!n) return
        const user = n.userId ?? (await ownerOf('v', n.videoId)) ?? (await ownerOf('c', n.clipId))
        if (!user) return
        const set = tabs.get(user)
        if (!set || set.size === 0) return
        const frame = sseFrame('job', toLiveEvent(n))
        for (const send of [...set]) {
          try { send(frame) } catch { /* a closed tab: its own close takes it away */ }
        }
      } catch {
        /* never throws */
      }
    },
    counts: () => ({ total, users: tabs.size }),
  }
}

/**
 * Where the LISTEN connection goes. LISTEN needs a session of its own: through PgBouncer in
 * transaction mode it would never hear anything, so then only a direct address will do.
 */
export function listenUrl(env: Record<string, string | undefined>): string | null {
  if (env.LIVE_UPDATES_DB_URL) return env.LIVE_UPDATES_DB_URL
  if (env.DB_POOLER === 'on') return env.DATABASE_DIRECT_URL || null
  return env.DATABASE_URL || null
}

/** One LISTEN connection; postgres.js reconnects it and listens again by itself */
export async function startPgSource(opts: { url: string; ssl: false | 'require'; onPayload: (p: string) => unknown }): Promise<{ stop: () => Promise<void> }> {
  const conn = postgres(opts.url, { max: 1, ssl: opts.ssl, onnotice: () => {}, connect_timeout: 15, keep_alive: 15 })
  try {
    const sub = await conn.listen(LIVE_CHANNEL, p => { void opts.onPayload(p) })
    return {
      stop: async () => {
        await sub.unlisten().catch(() => {})
        await conn.end({ timeout: 5 }).catch(() => {})
      },
    }
  } catch (e) {
    await conn.end({ timeout: 1 }).catch(() => {})
    throw e
  }
}
