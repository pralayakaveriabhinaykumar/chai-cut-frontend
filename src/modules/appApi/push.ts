import { createHash } from 'node:crypto'
import sql from '@/lib/db'
import { finishedNote, type FinishedJob } from '@/lib/notices'
import { activity } from '@/server/services/notices'

/**
 * Push notifications on the phone (plan stage 3): "Your video is read", "3 clips are ready", "Your reel is ready" —
 * the same finished jobs and the same words as the website's notices (lib/notices.ts finishedNote).
 *
 * The app registers its Expo push token for its sign-in (POST /api/app/v1/push/register). A sweep (instrumentation.ts)
 * looks every 30 s for jobs that finished in the last minutes for accounts with a phone registered, and sends each one
 * once to each phone: it is written to push_sent BEFORE sending, so several copies of the website never send it twice.
 * One Expo did not take (not reached, busy) is given back, and the next look sends it again, for LOOKBACK_MS.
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
    // (false: claimed, and Expo's answer not in yet. A copy from before this writes none: told)
    await sql`ALTER TABLE push_sent ADD COLUMN IF NOT EXISTS told BOOLEAN NOT NULL DEFAULT true`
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

const expo = ((url: string, init: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })) as unknown as Fetch
/** Sends to Expo (up to 100 at a time); tokens Expo says no longer exist are removed; `again`: not taken, worth another try */
export async function sendExpo(messages: PushMessage[], send: Fetch = expo): Promise<{ sent: number; gone: string[]; again: PushMessage[] }> {
  let sent = 0
  const again: PushMessage[] = []
  const gone: string[] = []
  const batches: PushMessage[][] = []
  for (let i = 0; i < messages.length; i += 100) batches.push(messages.slice(i, i + 100))
  for (let batch; (batch = batches.shift());) {
    try {
      const res = await send(EXPO_PUSH, {
        method: 'POST',
        headers: {
          Accept: 'application/json', 'Content-Type': 'application/json',
          ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
        },
        body: JSON.stringify(batch),
      })
      // (one notice it will not have must not hold up the others: each by itself)
      if (res.status === 400 && batch.length > 1) { batches.push(...batch.map(m => [m])); continue }
      if (!res.ok) throw new Error(`Expo answered ${res.status}`)
      const out = await res.json() as { data?: { status: string; message?: string; details?: { error?: string } }[] }
      for (const [k, m] of batch.entries()) {
        const t = out.data?.[k]
        if (t?.status === 'ok') sent++
        else if (t?.details?.error === 'DeviceNotRegistered') gone.push(m.to)
        else if (!t || t.details?.error === 'MessageRateExceeded') again.push(m)
        else console.warn('[push] Expo refused a notice:', t.details?.error ?? t.message)
      }
    } catch (e) {
      console.warn('[push] not sent, tried again shortly:', e instanceof Error ? e.message : e)
      again.push(...batch)
    }
  }
  for (const token of gone) await forgetTokens({ token })
  return { sent, gone, again }
}

/** Longer than one request to Expo takes */
const CLAIM_MS = 2 * 60_000
/** A job told to a phone (a claim of before has the job alone) */
const claimOf = (jobId: string, token: string) => `${jobId}|${createHash('md5').update(token).digest('hex')}`

/** One pass: the jobs finished lately, told to every phone of their person that was not told yet */
export async function pushSweep(send: Fetch = expo): Promise<number> {
  await ensurePushSchema()
  const since = new Date(Date.now() - LOOKBACK_MS)
  // Only the people with something to tell, in one question however many phones there are
  // (only phones still signed in: a sign-in ended by sign-out, the device limit or the admin gets nothing; what was done before
  //  a phone signed in is no news on it)
  const people = await sql<{ user_id: string; tokens: string[]; due: string[] }[]>`
    SELECT t.user_id, array_agg(DISTINCT t.token) AS tokens, array_agg(d.id || '|' || md5(t.token)) AS due
    FROM (
      SELECT j.id::text AS id, v.user_id, j.updated_at FROM jobs j
        LEFT JOIN clips c ON j.type = 'render' AND c.id::text = j.payload->>'clip_id'
        JOIN videos v ON v.id::text = COALESCE(c.video_id::text, j.payload->>'video_id')
      WHERE j.type IN ('transcribe', 'ai_edit', 'render') AND j.status IN ('done', 'failed') AND j.updated_at > ${since}
    ) d JOIN push_tokens t ON t.user_id = d.user_id JOIN user_sessions s ON s.id = t.sid AND s.ended_at IS NULL
    WHERE d.updated_at >= s.created_at AND NOT EXISTS (SELECT 1 FROM push_sent p WHERE p.job_id IN (d.id, d.id || '|' || md5(t.token)))
    GROUP BY t.user_id`
  let total = 0
  // (a few people at a time: a stop or an error in between concerns only them)
  for (let i = 0; i < people.length; i += 20) {
    const claims = new Map<string, PushMessage>()
    for (const { user_id, tokens, due } of people.slice(i, i + 20)) try {
      const { finished } = await activity(user_id, since)
      const mine = new Map(finished.flatMap(j => tokens.filter(t => due.includes(claimOf(j.id, t))).map(t => [claimOf(j.id, t), messageFor(j, t)] as const)))
      if (!mine.size) continue
      // (claimed first: the first copy of the website to write it sends it; the others skip it)
      const claimed = await sql<{ job_id: string }[]>`
        INSERT INTO push_sent (job_id, user_id, told) SELECT k, ${user_id}, false FROM unnest(${[...mine.keys()]}::text[]) k
        WHERE NOT EXISTS (SELECT 1 FROM push_sent p WHERE p.job_id = split_part(k, '|', 1)) ON CONFLICT (job_id) DO NOTHING RETURNING job_id`
      for (const c of claimed) claims.set(c.job_id, mine.get(c.job_id)!)
    } catch (e) { console.warn(`[push] ${user_id}: looked at again next time:`, e instanceof Error ? e.message : e) }
    if (!claims.size) continue
    // (each request renews the claims still to be told: a slow Expo never makes them look left behind)
    const { sent, again } = await sendExpo([...claims.values()], async (...a) => {
      await sql`UPDATE push_sent SET sent_at = now() WHERE job_id = ANY(${[...claims.keys()]}) AND NOT told`
      return send(...a)
    })
    total += sent
    const back = new Set(again.map(m => claimOf(m.data.jobId, m.to)))
    if (back.size) await sql`DELETE FROM push_sent WHERE job_id = ANY(${[...back]})`
    await sql`UPDATE push_sent SET told = true WHERE job_id = ANY(${[...claims.keys()].filter(k => !back.has(k))})`
  }
  // (old claims are kept a day: long past the look-back; one whose copy stopped before it was sent is free again after CLAIM_MS)
  await sql`DELETE FROM push_sent WHERE sent_at < now() - interval '1 day' OR (NOT told AND sent_at < ${new Date(Date.now() - CLAIM_MS)})`
  return total
}

let timer: ReturnType<typeof setInterval> | null = null
/** Started once per copy of the website (instrumentation.ts); off with PUSH_SWEEP=off */
export function startPushSweep(): void {
  if (timer || process.env.PUSH_SWEEP === 'off') return
  timer = setInterval(() => { pushSweep().catch(e => console.warn('[push] sweep failed:', e instanceof Error ? e.message : e)) }, SWEEP_MS)
  timer.unref?.()
}
