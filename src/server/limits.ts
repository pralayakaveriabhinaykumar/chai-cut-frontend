import { RespClient, type RedisLike } from '@/lib/ai/limiter'

/**
 * "At most `max` in `windowMs`", for each person, shared by every copy of the website through Redis (REDIS_URL). It was
 * counted in each copy's own memory, so two copies let twice as many through (plan task 2.7). No REDIS_URL: this
 * copy's memory, as before. Redis not answering: this copy's memory at half the number, and Redis is tried again 30 s
 * later — a limit never stops the site.
 */
export interface Limit { max: number; windowMs: number }

const RETRY_MS = 30_000
const LOCAL_SHARE = 0.5

/** The times of this person's last asks in a sorted set: old ones dropped, then all `n` fit or none do. Answers the wait in ms, 0 = go */
export const SLIDE_LUA = `
local now, win, max, n = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - win)
local have = redis.call('ZCARD', KEYS[1])
if have + n <= max then
  for i = 1, n do redis.call('ZADD', KEYS[1], now, ARGV[5] .. ':' .. i) end
  redis.call('PEXPIRE', KEYS[1], win)
  return 0
end
local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
return math.max(1, (tonumber(first[2]) or now) + win - now)`

export class Limits {
  private asks = new Map<string, number[]>()
  private downUntil = 0
  constructor(private redis: RedisLike | null = null) {}

  /** How long to wait, in ms; 0 = allowed, and counted */
  async wait(name: string, who: string, { max, windowMs }: Limit, n = 1, now = Date.now()): Promise<number> {
    const key = `lim:${name}:${who}`
    let most = max
    if (this.redis) {
      if (now >= this.downUntil) {
        try { return Number(await this.redis.eval(SLIDE_LUA, [key], [now, windowMs, max, n, crypto.randomUUID()])) } catch (e) {
          this.downUntil = now + RETRY_MS
          console.warn('[limits] Redis did not answer, counting here for a while:', e instanceof Error ? e.message : e)
        }
      }
      // (never less than one ask that is allowed on its own)
      most = Math.max(n <= max ? n : 1, Math.ceil(max * LOCAL_SHARE))
    }
    const recent = (this.asks.get(key) ?? []).filter(t => now - t < windowMs)
    this.asks.delete(key)
    const ok = recent.length + n <= most
    if (ok) for (let i = 0; i < n; i++) recent.push(now)
    if (recent.length) this.asks.set(key, recent)
    if (this.asks.size > 10_000) this.asks.delete(this.asks.keys().next().value as string)
    return ok ? 0 : Math.max(1, (recent[0] ?? now) + windowMs - now)
  }
  async allow(name: string, who: string, limit: Limit, n = 1, now = Date.now()): Promise<boolean> {
    return await this.wait(name, who, limit, n, now) === 0
  }
}

const url = process.env.REDIS_URL?.trim()
export const limits = new Limits(url ? new RespClient(url, { timeoutMs: 300 }) : null)
