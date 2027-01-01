import sql from '@/lib/db'
import { RespClient } from '@/lib/ai/limiter'
import { logError } from './log'

/**
 * Is the site able to work: the database answers, and jobs are being taken. Redis too, but the site works without it
 * (limits.ts), so it is told and doesn't count. Open to anyone, so looked at only once in 5 s whoever asks.
 */
export interface Health { ok: boolean; database: boolean; queue: boolean; redis: boolean | null; time: string }

const KEEP_MS = 5_000, WAIT_MS = 4_000
/** A job waiting this long while no job at all moved: nobody is taking them (a busy queue still moves) */
const STUCK_MIN = 10

let last: { at: number; it: Promise<Health> } | null = null
export function health(now = Date.now()): Promise<Health> {
  if (!last || now - last.at > KEEP_MS) last = { at: now, it: look() }
  return last.it
}

const within = <T>(p: Promise<T>): Promise<T> => {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error('no answer in time')), WAIT_MS) })]).finally(() => clearTimeout(t))
}

async function look(): Promise<Health> {
  const url = process.env.REDIS_URL?.trim()
  const [jobs, redis] = await Promise.all([
    within(askOnce())
      .then(s => ({ stuck: s })).catch(e => { logError('health', e); return null }),
    url ? ping(url) : null,
  ])
  const database = jobs !== null, queue = jobs !== null && !jobs.stuck
  return { ok: database && queue, database, queue, redis, time: new Date().toISOString() }
}

/** (one at a time: a database that hangs must not lose a connection to every look; one that went silent is given up after a minute) */
let asking: { since: number; answer: Promise<boolean> } | null = null
function askOnce(): Promise<boolean> {
  if (!asking || Date.now() - asking.since > 60_000) {
    const mine = { since: Date.now(), answer: stuck().finally(() => { if (asking === mine) asking = null }) }
    asking = mine
  }
  return asking.answer
}
async function stuck(): Promise<boolean> {
  // A job under way counts only while its worker says so (every 30 s, job_heartbeats, the worker's queue.ts): when they all die,
  // nobody is left to put it back in the queue, and it stays "processing"
  const [beats] = await sql<{ t: string | null }[]>`SELECT to_regclass('job_heartbeats')::text AS t`
  const [r] = await sql<{ stuck: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM jobs WHERE status = 'queued' AND updated_at < now() - make_interval(mins => ${STUCK_MIN}))
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.status = 'processing' AND (j.updated_at > now() - interval '3 minutes'
        ${beats.t ? sql`OR EXISTS (SELECT 1 FROM job_heartbeats h WHERE h.job_id = j.id AND h.at > now() - interval '3 minutes')` : sql``}))
      AND NOT EXISTS (SELECT 1 FROM jobs WHERE status IN ('done', 'failed') AND updated_at > now() - make_interval(mins => ${STUCK_MIN})) AS stuck`
  return r.stuck
}

let client: RespClient | null = null
async function ping(url: string): Promise<boolean> {
  try { await within((client ??= new RespClient(url, { timeoutMs: 1000 })).command(['PING'])); return true } catch { return false }
}
