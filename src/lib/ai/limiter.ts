/**
 * One shared AI limiter (spec 015 FR-13, T091) and busy mode (T092).
 *
 * A token bucket per model (requests a minute and tokens a minute), sized by AI_LIMITS, shared by every website
 * copy and worker through Redis when REDIS_URL is set; else each process keeps its own bucket. Two classes: a
 * person waiting goes first, background work leaves the last AI_LIMIT_RESERVE (20 %) of each bucket to them.
 * Redis down → each copy uses a smaller local bucket (AI_LIMIT_LOCAL_SHARE, 25 % of the size) and tries Redis
 * again 30 s later (spec 015 11.1 fallback row). A wait never fails a request: after AI_LIMIT_MAX_WAIT_MS it goes.
 *
 * Busy mode: a wait past AI_BUSY_WAIT_MS (15 s), or a ladder where every rung stayed busy (router.ts), sets a flag
 * for AI_BUSY_HOLD_MS (60 s). Features with optional extras read isBusy() and skip them with a message.
 *
 * Used only inside lib/gemini.ts's AI_ROUTER path: with AI_ROUTER unset nothing here runs and isBusy() is false.
 *
 *   AI_LIMITS  JSON: {"vertex:gemini-2.5-flash": {"rpm": 600, "tpm": 2000000}, "gemini-3.5-flash-lite": {...}, "*": {...}}
 *              keys "<rung>:<model>", then "<model>", then "*"; unset or junk = no limit (as today)
 *
 * No imports outside Node's own (the Redis client below is a small RESP client: no package): this file is the same in
 * both repos (worker and website src/lib/ai/limiter.ts). Keep the two identical.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Socket } from 'node:net'

export type AiClass = 'waiting' | 'background'
/** Requests a minute and tokens a minute (0 = no limit on that one) */
export interface LimitSpec { rpm: number; tpm: number }
/** One bucket: requests left, tokens left, when last counted (ms) */
export interface BucketState { r: number; t: number; at: number }

type Env = Record<string, string | undefined>

/** The size of a bucket for a rung and model, from AI_LIMITS; null = no limit */
export function parseLimits(env: Env = process.env): (rung: string, model: string) => LimitSpec | null {
  let table: Record<string, { rpm?: unknown; tpm?: unknown }> = {}
  try {
    const parsed = JSON.parse(env.AI_LIMITS ?? '')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) table = parsed
  } catch { /* unset or junk: no limits */ }
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
  return (rung, model) => {
    const row = table[`${rung}:${model}`] ?? table[model] ?? table['*']
    if (!row || typeof row !== 'object') return null
    const spec = { rpm: n(row.rpm), tpm: n(row.tpm) }
    return spec.rpm || spec.tpm ? spec : null
  }
}

/**
 * One step of a bucket (the same sum as BUCKET_LUA, kept in step): refill by the time since it was last counted,
 * then take one request and `need` tokens, or say how long to wait. Background work must leave `reserve` (a share
 * of the bucket) for people waiting. A request bigger than the bucket waits for a full bucket, not forever.
 */
export function bucketStep(state: BucketState | null, spec: LimitSpec, need: number, cls: AiClass, reserve: number, now: number): { state: BucketState; waitMs: number } {
  const dt = state ? Math.max(0, now - state.at) : 0
  let r = Math.min(spec.rpm, (state ? state.r : spec.rpm) + dt * spec.rpm / 60_000)
  let t = Math.min(spec.tpm, (state ? state.t : spec.tpm) + dt * spec.tpm / 60_000)
  const short = (level: number, cap: number, cost: number) => {
    if (cap <= 0) return 0
    const want = Math.min(cap, Math.min(cost, cap) + (cls === 'background' ? reserve * cap : 0))
    return level >= want ? 0 : Math.ceil((want - level) * 60_000 / cap)
  }
  const waitMs = Math.max(short(r, spec.rpm, 1), short(t, spec.tpm, need))
  if (!waitMs) {
    if (spec.rpm > 0) r -= 1
    if (spec.tpm > 0) t -= Math.min(need, spec.tpm)
  }
  return { state: { r, t, at: now }, waitMs }
}

/** The bucket in Redis: one atomic step, Redis's own clock (copies' clocks may differ). ARGV: rpm, tpm, need, reserve, background (1/0) */
export const BUCKET_LUA = `
if redis.replicate_commands then pcall(redis.replicate_commands) end
local tm = redis.call('TIME')
local now = tonumber(tm[1]) * 1000 + math.floor(tonumber(tm[2]) / 1000)
local rpm, tpm, need, reserve, bg = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local h = redis.call('HMGET', KEYS[1], 'r', 't', 'at')
local at = tonumber(h[3]) or now
local dt = math.max(0, now - at)
local r = math.min(rpm, (tonumber(h[1]) or rpm) + dt * rpm / 60000)
local t = math.min(tpm, (tonumber(h[2]) or tpm) + dt * tpm / 60000)
local function short(level, cap, cost)
  if cap <= 0 then return 0 end
  local floor = 0
  if bg == 1 then floor = reserve * cap end
  local want = math.min(cap, math.min(cost, cap) + floor)
  if level >= want then return 0 end
  return math.ceil((want - level) * 60000 / cap)
end
local wait = math.max(short(r, rpm, 1), short(t, tpm, need))
if wait == 0 then
  if rpm > 0 then r = r - 1 end
  if tpm > 0 then t = t - math.min(need, tpm) end
end
redis.call('HSET', KEYS[1], 'r', r, 't', t, 'at', now)
redis.call('PEXPIRE', KEYS[1], 120000)
return wait
`

/** Where buckets live: answers how long to wait (0 = taken) */
export interface BucketStore {
  take(key: string, spec: LimitSpec, need: number, cls: AiClass, reserve: number): Promise<number>
}

/** Buckets in this process */
export function localStore(now: () => number = Date.now): BucketStore {
  const buckets = new Map<string, BucketState>()
  return {
    async take(key, spec, need, cls, reserve) {
      const { state, waitMs } = bucketStep(buckets.get(key) ?? null, spec, need, cls, reserve, now())
      buckets.set(key, state)
      return waitMs
    },
  }
}

/** Just what the limiter needs from a Redis client */
export interface RedisLike { eval(script: string, keys: string[], args: Array<string | number>): Promise<unknown> }

/** Buckets in Redis, shared by every copy */
export function redisStore(client: RedisLike): BucketStore {
  return {
    async take(key, spec, need, cls, reserve) {
      const wait = Number(await client.eval(BUCKET_LUA, [`ai:limit:${key}`], [spec.rpm, spec.tpm, Math.ceil(need), reserve, cls === 'background' ? 1 : 0]))
      if (!Number.isFinite(wait)) throw new Error('Redis gave no wait')
      return Math.max(0, wait)
    },
  }
}

export interface LimiterOptions {
  limits: (rung: string, model: string) => LimitSpec | null
  /** Shared buckets (Redis); missing = each process on its own */
  shared?: BucketStore | null
  /** This process's buckets (also the fallback while the shared one is down) */
  local?: BucketStore
  /** The local bucket's share of the size while the shared one is down (default 0.25) */
  localShare?: number
  /** Share of a bucket background work leaves to people waiting (default 0.2) */
  reserve?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** A wait this long sets busy mode (default 15 s) */
  busyWaitMs?: number
  /** Busy mode lasts this long after it was last set (default 60 s) */
  busyHoldMs?: number
  /** After this long a request goes anyway (default 120 s): slower, never stuck */
  maxWaitMs?: number
  /** How often a waiting request looks again (default 1 s) */
  pollMs?: number
  /** After a shared-bucket error, the local one is used this long before Redis is tried again (default 30 s) */
  retrySharedMs?: number
}

export class Limiter {
  private readonly o: Required<Omit<LimiterOptions, 'shared'>> & { shared: BucketStore | null }
  private sharedDownUntil = 0
  private busyUntil = 0
  /** People waiting in this process, by bucket: background asks there wait behind them */
  private readonly waitingHere = new Map<string, number>()

  constructor(opts: LimiterOptions) {
    const now = opts.now ?? Date.now
    this.o = {
      limits: opts.limits, shared: opts.shared ?? null, local: opts.local ?? localStore(now),
      localShare: opts.localShare ?? 0.25, reserve: opts.reserve ?? 0.2, now,
      sleep: opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms))),
      busyWaitMs: opts.busyWaitMs ?? 15_000, busyHoldMs: opts.busyHoldMs ?? 60_000, maxWaitMs: opts.maxWaitMs ?? 120_000,
      pollMs: opts.pollMs ?? 1000, retrySharedMs: opts.retrySharedMs ?? 30_000,
    }
  }

  /** Waits until this request may go: one request and `tokens` tokens from `rung`:`model`'s bucket */
  async take(rung: string, model: string, tokens: number, cls: AiClass): Promise<{ waitedMs: number; via: 'none' | 'shared' | 'local' }> {
    const spec = this.o.limits(rung, model)
    if (!spec) return { waitedMs: 0, via: 'none' }
    const key = `${rung}:${model}`
    const start = this.o.now()
    if (cls === 'waiting') this.waitingHere.set(key, (this.waitingHere.get(key) ?? 0) + 1)
    try {
      for (;;) {
        const yieldToPeople = cls === 'background' && (this.waitingHere.get(key) ?? 0) > 0
        const { wait, via } = yieldToPeople ? { wait: this.o.pollMs, via: 'local' as const } : await this.ask(key, spec, tokens, cls)
        const waited = this.o.now() - start
        if (!wait) return { waitedMs: waited, via }
        if (wait >= this.o.busyWaitMs || waited >= this.o.busyWaitMs) this.markBusy()
        if (waited >= this.o.maxWaitMs) {
          this.markBusy()
          return { waitedMs: waited, via }
        }
        await this.o.sleep(Math.max(1, Math.min(wait, this.o.pollMs, this.o.maxWaitMs - waited)))
      }
    } finally {
      if (cls === 'waiting') {
        const left = (this.waitingHere.get(key) ?? 1) - 1
        if (left > 0) this.waitingHere.set(key, left)
        else this.waitingHere.delete(key)
      }
    }
  }

  private async ask(key: string, spec: LimitSpec, tokens: number, cls: AiClass): Promise<{ wait: number; via: 'shared' | 'local' }> {
    const { shared, local, reserve, localShare } = this.o
    if (shared && this.o.now() >= this.sharedDownUntil) {
      try {
        return { wait: await shared.take(key, spec, tokens, cls, reserve), via: 'shared' }
      } catch (e) {
        this.sharedDownUntil = this.o.now() + this.o.retrySharedMs
        console.warn(`[ai-limit] shared limit unreachable (${e instanceof Error ? e.message.slice(0, 120) : e}): this copy's own smaller limit for ${Math.round(this.o.retrySharedMs / 1000)} s`)
      }
    }
    if (!shared) return { wait: await local.take(key, spec, tokens, cls, reserve), via: 'local' }
    const small = { rpm: spec.rpm * localShare, tpm: spec.tpm * localShare }
    return { wait: await local.take(`fallback:${key}`, small, tokens, cls, reserve), via: 'local' }
  }

  markBusy(): void { this.busyUntil = this.o.now() + this.o.busyHoldMs }
  busy(): boolean { return this.o.now() < this.busyUntil }
  close(): void { /* the Redis client is closed by its owner */ }
}

// ── The process's limiter ────────────────────────────────────────────────────

let proc: { limiter: Limiter; client: RespClient | null } | null = null

function fromEnv(env: Env): { limiter: Limiter; client: RespClient | null } {
  const num = (v: string | undefined, d: number) => { const n = Number(v); return v != null && v.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : d }
  const url = env.REDIS_URL?.trim()
  const client = url ? new RespClient(url, { timeoutMs: num(env.AI_LIMIT_REDIS_TIMEOUT_MS, 1000) }) : null
  const limiter = new Limiter({
    limits: parseLimits(env), shared: client ? redisStore(client) : null,
    reserve: Math.min(0.9, num(env.AI_LIMIT_RESERVE, 0.2)), localShare: Math.min(1, num(env.AI_LIMIT_LOCAL_SHARE, 0.25)),
    busyWaitMs: num(env.AI_BUSY_WAIT_MS, 15_000), busyHoldMs: num(env.AI_BUSY_HOLD_MS, 60_000), maxWaitMs: num(env.AI_LIMIT_MAX_WAIT_MS, 120_000),
  })
  return { limiter, client }
}

/** This process's limiter (made from the env the first time it is asked for) */
export function aiLimiter(): Limiter {
  proc ??= fromEnv(process.env)
  return proc.limiter
}

/** Tests: start again (from `env` when given, else the next aiLimiter() reads process.env) */
export function resetAiLimiter(env?: Env): void {
  proc?.client?.close()
  proc = env ? fromEnv(env) : null
}

const classScope = new AsyncLocalStorage<AiClass>()
/** Every AI call made while `fn` runs is of class `cls` (unless the call names its own) */
export function withAiClass<T>(cls: AiClass, fn: () => Promise<T>): Promise<T> {
  return classScope.run(cls, fn)
}
/** The class of a call that names none: withAiClass's, else AI_DEFAULT_CLASS ('background'), else 'waiting' */
export function aiClassNow(env: Env = process.env): AiClass {
  const scoped = classScope.getStore()
  if (scoped) return scoped
  return (env.AI_DEFAULT_CLASS ?? '').trim().toLowerCase() === 'background' ? 'background' : 'waiting'
}

/** Busy mode: true while AI is overloaded (AI_ROUTER on only). Features skip optional extras while it is */
export function isBusy(env: Env = process.env): boolean {
  if ((env.AI_ROUTER ?? '').trim().toLowerCase() !== 'on') return false
  return proc?.limiter.busy() ?? false
}

/** Sets busy mode (router.ts: every rung stayed busy) */
export function markBusy(): void { aiLimiter().markBusy() }

/** The message features show (or log) when they skip an extra in busy mode */
export const BUSY_MESSAGE = 'AI is very busy right now, so this optional extra was skipped. Try it again in a few minutes.'

/** A rough count of a request's tokens, for the tokens-a-minute bucket: text ~4 letters a token, a picture ~260
 *  (low resolution), other media ~1 a KB (sound: 32 a second ≈ 32 KB of WAV), plus the answer (default 1000) */
export function estimateTokens(input: string | Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>, maxOutputTokens?: number): number {
  const out = maxOutputTokens ?? 1000
  if (typeof input === 'string') return Math.ceil(input.length / 4) + out
  let n = 0
  for (const p of input) {
    if ('text' in p) n += Math.ceil(p.text.length / 4)
    else if (/^image\//i.test(p.inlineData.mimeType)) n += 260
    else n += Math.ceil((p.inlineData.data.length * 3) / 4 / 1000)
  }
  return n + out
}

// ── A small Redis client (RESP2 over TCP or TLS): only what the limiter needs ─────────

class RespError extends Error {}

/** A command as RESP: an array of bulk strings */
export function encodeCommand(args: Array<string | number>): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`)]
  for (const a of args) {
    const b = Buffer.from(String(a), 'utf8')
    parts.push(Buffer.from(`$${b.length}\r\n`), b, Buffer.from('\r\n'))
  }
  return Buffer.concat(parts)
}

/** One reply from `at`: its value and where the next starts, or null when it has not all come yet */
export function parseReply(buf: Buffer, at: number): { value: unknown; next: number } | null {
  if (at >= buf.length) return null
  const end = buf.indexOf('\r\n', at)
  if (end < 0) return null
  const type = buf[at]
  const line = buf.toString('utf8', at + 1, end)
  const after = end + 2
  switch (type) {
    case 0x2b: return { value: line, next: after }                       // +
    case 0x2d: return { value: new RespError(line), next: after }        // -
    case 0x3a: return { value: Number(line), next: after }               // :
    case 0x24: {                                                          // $
      const n = Number(line)
      if (n < 0) return { value: null, next: after }
      if (buf.length < after + n + 2) return null
      return { value: buf.toString('utf8', after, after + n), next: after + n + 2 }
    }
    case 0x2a: {                                                          // *
      const n = Number(line)
      if (n < 0) return { value: null, next: after }
      const out: unknown[] = []
      let p = after
      for (let i = 0; i < n; i++) {
        const got = parseReply(buf, p)
        if (!got) return null
        out.push(got.value)
        p = got.next
      }
      return { value: out, next: p }
    }
    default: throw new RespError(`Redis sent something unexpected (${String.fromCharCode(type)})`)
  }
}

/**
 * One connection to Redis (redis:// or rediss://, user and password and database from the URL), made on first use
 * and again after a failure. Every command has a time limit; a failure rejects everything in flight (the limiter
 * then uses its local bucket).
 */
export class RespClient implements RedisLike {
  private ready: Promise<Socket> | null = null
  private sock: Socket | null = null
  private buf: Buffer = Buffer.alloc(0)
  private pending: Array<{ resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }> = []
  private readonly timeoutMs: number

  constructor(private readonly url: string, opts: { timeoutMs?: number } = {}) {
    this.timeoutMs = opts.timeoutMs ?? 1000
  }

  async command(args: Array<string | number>): Promise<unknown> {
    return this.send(await this.connect(), args)
  }

  eval(script: string, keys: string[], args: Array<string | number>): Promise<unknown> {
    return this.command(['EVAL', script, keys.length, ...keys, ...args])
  }

  close(): void {
    const s = this.sock
    this.fail(new Error('Redis connection closed'))
    s?.destroy()
  }

  private connect(): Promise<Socket> {
    this.ready ??= (async () => {
      const u = new URL(this.url)
      const secure = u.protocol === 'rediss:'
      const host = u.hostname.replace(/^\[|\]$/g, '')
      const port = Number(u.port) || 6379
      const sock = await new Promise<Socket>((resolve, reject) => {
        const go = async () => {
          const s: Socket = secure
            ? (await import('node:tls')).connect({ host, port, servername: host })
            : (await import('node:net')).connect({ host, port })
          const timer = setTimeout(() => { s.destroy(); reject(new Error('Redis did not answer in time')) }, this.timeoutMs)
          s.once(secure ? 'secureConnect' : 'connect', () => { clearTimeout(timer); resolve(s) })
          s.once('error', e => { clearTimeout(timer); reject(e) })
        }
        go().catch(reject)
      })
      sock.setNoDelay(true)
      sock.unref()
      sock.on('data', d => this.onData(d))
      sock.on('error', e => this.fail(e))
      sock.on('close', () => this.fail(new Error('Redis connection closed')))
      this.sock = sock
      const user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password)
      if (pass) await this.send(sock, user ? ['AUTH', user, pass] : ['AUTH', pass])
      const db = u.pathname.replace(/^\//, '')
      if (db && db !== '0') await this.send(sock, ['SELECT', db])
      return sock
    })().catch(e => {
      this.sock?.destroy()
      this.sock = null
      this.ready = null
      throw e
    })
    return this.ready
  }

  private send(sock: Socket, args: Array<string | number>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('Redis did not answer in time')), this.timeoutMs)
      this.pending.push({ resolve, reject, timer })
      sock.write(encodeCommand(args))
    })
  }

  private onData(d: Buffer): void {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d
    let at = 0
    try {
      for (;;) {
        const got = parseReply(this.buf, at)
        if (!got) break
        at = got.next
        const p = this.pending.shift()
        if (!p) continue
        clearTimeout(p.timer)
        if (got.value instanceof RespError) p.reject(got.value)
        else p.resolve(got.value)
      }
    } catch (e) {
      this.fail(e instanceof Error ? e : new Error(String(e)))
      return
    }
    this.buf = this.buf.subarray(at)
  }

  /** The connection is gone or out of step: everything in flight fails, the next command connects again */
  private fail(e: Error): void {
    const s = this.sock
    this.sock = null
    this.ready = null
    this.buf = Buffer.alloc(0)
    for (const p of this.pending.splice(0)) { clearTimeout(p.timer); p.reject(e) }
    if (s && !s.destroyed) s.destroy()
  }
}
