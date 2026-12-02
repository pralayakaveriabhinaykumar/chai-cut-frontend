import sql from '@/lib/db'

/**
 * Crashes in the browser, sent by the error pages (lib/reportClientError.ts) so we can see why a page broke
 * (user, 2026-12-01: an editor crash after picking a transition could not be reproduced, and the error had only
 * been written to that user's own browser console). Kept in client_errors and printed as one line in the logs
 * ("[client-error] …"). Each report is cut to a size, and each sender (account, else address) is allowed a few
 * a minute, so the table can't be filled from outside.
 */
export const CLIENT_ERRORS_SCHEMA = `CREATE TABLE IF NOT EXISTS client_errors (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id UUID,
  place TEXT NOT NULL,
  path TEXT,
  clip_id UUID,
  message TEXT NOT NULL,
  stack TEXT,
  digest TEXT,
  client_version TEXT,
  server_version TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS client_errors_created_idx ON client_errors (created_at DESC)`

export const LIMITS = { message: 1_000, stack: 8_000, path: 500, userAgent: 400, digest: 100, version: 64, place: 32 }
/** Reports one sender may send in WINDOW_MS (beyond them: dropped, not stored) */
export const PER_SENDER = 20
export const WINDOW_MS = 10 * 60_000
const PLACES = new Set(['editor', 'page', 'global'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ClientErrorReport {
  place: string
  path: string | null
  clipId: string | null
  message: string
  stack: string | null
  digest: string | null
  clientVersion: string | null
  userAgent: string | null
}

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return s ? s.slice(0, max) : null
}

/** What a sent body may hold, each field cut to its size; null when it isn't a report at all */
export function cleanReport(body: unknown, userAgent: string | null): ClientErrorReport | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const message = text(b.message, LIMITS.message)
  const place = text(b.place, LIMITS.place)
  if (!message || !place || !PLACES.has(place)) return null
  const clip = text(b.clipId, 40)
  return {
    place,
    path: text(b.path, LIMITS.path),
    clipId: clip && UUID.test(clip) ? clip : null,
    message,
    stack: text(b.stack, LIMITS.stack),
    digest: text(b.digest, LIMITS.digest),
    clientVersion: text(b.clientVersion, LIMITS.version),
    userAgent: text(userAgent, LIMITS.userAgent),
  }
}

// Reports per sender in the current window (this process only: enough to stop a flood, not an exact count)
const sent = new Map<string, { n: number; since: number }>()

/** True while `sender` may still send a report (and counts this one) */
export function allowed(sender: string, now = Date.now()): boolean {
  const s = sent.get(sender)
  if (!s || now - s.since >= WINDOW_MS) {
    if (sent.size > 10_000) sent.clear()
    sent.set(sender, { n: 1, since: now })
    return true
  }
  if (s.n >= PER_SENDER) return false
  s.n++
  return true
}

let schema: Promise<unknown> | null = null

/** Keeps the report (and prints it in the logs); never throws to its caller */
export async function recordClientError(r: ClientErrorReport, userId: string | null): Promise<void> {
  const serverVersion = (process.env.RAILWAY_GIT_COMMIT_SHA ?? '').slice(0, 12) || null
  console.error(`[client-error] ${r.place} ${r.path ?? ''} user=${userId ?? '-'} clip=${r.clipId ?? '-'} client=${r.clientVersion ?? '?'} server=${serverVersion ?? '?'}: ${r.message.replace(/\s+/g, ' ').slice(0, 300)}`)
  try {
    schema ??= sql.unsafe(CLIENT_ERRORS_SCHEMA).catch(e => { schema = null; throw e })
    await schema
    await sql`
      INSERT INTO client_errors (user_id, place, path, clip_id, message, stack, digest, client_version, server_version, user_agent)
      VALUES (${userId}, ${r.place}, ${r.path}, ${r.clipId}, ${r.message}, ${r.stack}, ${r.digest}, ${r.clientVersion}, ${serverVersion}, ${r.userAgent})`
  } catch (e) {
    console.error('[client-error] could not be kept:', e instanceof Error ? e.message : e)
  }
}
