import sql from '@/lib/db'
import { finishedNote, type FinishedJob } from '@/lib/notices'
import { activity } from '@/server/services/notices'

/**
 * Push notifications on the phone (plan stage 3): "Your video is read", "3 clips are ready", "Your reel is ready" —
 * the same finished jobs and the same words as the website's notices (lib/notices.ts finishedNote).
 *
 * The app registers its Expo push token for its sign-in (POST /api/app/v1/push/register). A sweep (instrumentation.ts)
 * looks every 30 s for jobs that finished in the last minutes for accounts with a phone registered, and sends each one
 * once: the job id is written to push_sent BEFORE sending, so several copies of the website never send it twice.
 * Delivery goes through Expo's push service (Apple's APNs and Google's FCM behind it). A token Expo says is gone is
 * removed. Signing out removes the phone's tokens.
 */

const EXPO_PUSH = 'https://exp.host/--/api/v2/push/send'
/** How far back the sweep looks (jobs that finished while the sweep wasn't running, a deploy, are still told) */
const LOOKBACK_MS = 15 * 60_000
const SWEEP_MS = 30_000

let ready: Promise<void> | null = null
export function ensurePushSchema(): Promise<void> {
  ready ??= (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS push_tokens (
        token TEXT PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sid TEXT,
        platform TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS push_tokens_user_idx ON push_tokens (user_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS push_sent (
        job_id TEXT PRIMARY KEY,
        user_id UUID,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
  })().catch(e => { ready = null; throw e })
  return ready
}

/** Only Expo push tokens are kept: ExponentPushToken[…] / ExpoPushToken[…] */
export const looksLikeExpoToken = (t: string): boolean => /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$/.test(t)

export async function registerToken(userId: string, sid: string, token: string, platform: string | null): Promise<void> {
  await ensurePushSchema()
  // (a token moves with the phone: a new sign-in on it takes the token over)
  await sql`
    INSERT INTO push_tokens (token, user_id, sid, platform) VALUES (${token}, ${userId}, ${sid}, ${platform})
    ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, sid = EXCLUDED.sid, platform = EXCLUDED.platform, last_seen_at = now()`
}

export async function forgetTokens(by: { sid: string } | { token: string }): Promise<void> {
  await ensurePushSchema()
  if ('sid' in by) await sql`DELETE FROM push_tokens WHERE sid = ${by.sid}`
  else await sql`DELETE FROM push_tokens WHERE token = ${by.token}`
}

export interface PushMessage { to: string; title: string; body: string; data: { url: string; jobId: string }; sound: 'default' }

/** A finished job as a phone notification; `url` is where tapping it opens in the app */
export function messageFor(j: FinishedJob, to: string): PushMessage {
  const n = finishedNote(j)
  const url = j.kind === 'export' && j.clipId ? `/clip/${j.clipId}` : `/video/${j.videoId}`
  return { to, title: n.title, body: n.body, data: { url, jobId: j.id }, sound: 'default' }
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** Sends to Expo (up to 100 at a time); tokens Expo says no longer exist are removed */
export async function sendExpo(messages: PushMessage[], send: Fetch = fetch as unknown as Fetch): Promise<{ sent: number; gone: string[] }> {
  let sent = 0
  const gone: string[] = []
  for (let i = 0; i < messages.length; i += 100) {
    const batch = messages.slice(i, i + 100)
    const res = await send(EXPO_PUSH, {
      method: 'POST',
      headers: {
        Accept: 'application/json', 'Content-Type': 'application/json',
        ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(batch),
    })
    if (!res.ok) { console.warn('[push] Expo answered', res.status); continue }
    const out = await res.json() as { data?: { status: string; details?: { error?: string } }[] }
    out.data?.forEach((t, k) => {
      if (t.status === 'ok') sent++
      else if (t.details?.error === 'DeviceNotRegistered') gone.push(batch[k].to)
    })
  }
  for (const token of gone) await forgetTokens({ token })
  return { sent, gone }
}

/** One pass: every account with a phone registered, its jobs finished lately and not told yet */
export async function pushSweep(send?: Fetch): Promise<number> {
  await ensurePushSchema()
  // (only phones still signed in: a sign-in ended by sign-out, the device limit or the admin gets nothing)
  const users = await sql<{ user_id: string }[]>`
    SELECT DISTINCT t.user_id FROM push_tokens t JOIN user_sessions s ON s.id = t.sid WHERE s.ended_at IS NULL`
  const since = new Date(Date.now() - LOOKBACK_MS)
  let total = 0
  for (const { user_id } of users) {
    const { finished } = await activity(user_id, since).catch(() => ({ finished: [] as FinishedJob[] }))
    if (!finished.length) continue
    const tokens = (await sql<{ token: string }[]>`
      SELECT t.token FROM push_tokens t JOIN user_sessions s ON s.id = t.sid
      WHERE t.user_id = ${user_id} AND s.ended_at IS NULL`).map(r => r.token)
    if (!tokens.length) continue
    const messages: PushMessage[] = []
    for (const j of finished) {
      // (claimed first: the first copy of the website to write it sends it; the others skip it)
      const [claimed] = await sql`INSERT INTO push_sent (job_id, user_id) VALUES (${j.id}, ${user_id}) ON CONFLICT (job_id) DO NOTHING RETURNING job_id`
      if (!claimed) continue
      for (const t of tokens) messages.push(messageFor(j, t))
    }
    if (messages.length) total += (await sendExpo(messages, send)).sent
  }
  // (old claims are kept a day: long past the look-back)
  await sql`DELETE FROM push_sent WHERE sent_at < now() - interval '1 day'`
  return total
}

let timer: ReturnType<typeof setInterval> | null = null
/** Started once per copy of the website (instrumentation.ts); off with PUSH_SWEEP=off */
export function startPushSweep(): void {
  if (timer || process.env.PUSH_SWEEP === 'off') return
  timer = setInterval(() => { pushSweep().catch(e => console.warn('[push] sweep failed:', e instanceof Error ? e.message : e)) }, SWEEP_MS)
  timer.unref?.()
}
