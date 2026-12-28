import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type AddressInfo } from 'node:net'
import {
  Limiter, bucketStep, localStore, redisStore, parseLimits, estimateTokens, isBusy, markBusy, aiLimiter, resetAiLimiter,
  RespClient, parseReply, encodeCommand, BUCKET_LUA, type BucketState, type LimitSpec, type RedisLike,
} from './limiter.js'

/** A fake clock: sleeping moves it on (never back), then lets other waiters run */
function fakeClock(start = 1_000_000) {
  const c = {
    t: start,
    now: () => c.t,
    sleep: async (ms: number) => { const until = c.t + ms; await new Promise(r => setImmediate(r)); c.t = Math.max(c.t, until) },
  }
  return c
}
const only = (spec: LimitSpec) => () => spec

/** A fake Redis: EVAL of the bucket script runs the same step on one shared map (as one Redis would for every worker) */
function fakeRedis(clock: { now: () => number }) {
  const data = new Map<string, BucketState>()
  let calls = 0, fail = false
  const client: RedisLike = {
    async eval(script, keys, args) {
      calls++
      if (fail) throw new Error('ECONNREFUSED')
      assert.equal(script, BUCKET_LUA)
      const [rpm, tpm, need, reserve, bg] = args.map(Number)
      const { state, waitMs } = bucketStep(data.get(keys[0]) ?? null, { rpm, tpm }, need, bg ? 'background' : 'waiting', reserve, clock.now())
      data.set(keys[0], state)
      return waitMs
    },
  }
  return { client, data, calls: () => calls, setFail: (f: boolean) => { fail = f } }
}

test('no limits set: take returns at once and asks no store', async () => {
  const clock = fakeClock()
  let asked = 0
  const lim = new Limiter({ limits: () => null, local: { take: async () => { asked++; return 0 } }, now: clock.now, sleep: clock.sleep })
  const r = await lim.take('vertex', 'gemini-2.5-flash', 5000, 'waiting')
  assert.equal(r.waitedMs, 0)
  assert.equal(r.via, 'none')
  assert.equal(asked, 0)
})

test('requests a minute: a full bucket lets rpm through, the next one waits for a refill', async () => {
  const clock = fakeClock()
  const lim = new Limiter({ limits: only({ rpm: 2, tpm: 0 }), local: localStore(clock.now), now: clock.now, sleep: clock.sleep, reserve: 0 })
  assert.equal((await lim.take('vertex', 'm', 10, 'waiting')).waitedMs, 0)
  assert.equal((await lim.take('vertex', 'm', 10, 'waiting')).waitedMs, 0)
  const third = await lim.take('vertex', 'm', 10, 'waiting')
  assert.ok(third.waitedMs >= 29_000 && third.waitedMs <= 31_000, `waited ${third.waitedMs}`)
})

test('tokens a minute: a big ask waits for its tokens; one bigger than the bucket waits for a full bucket, not forever', async () => {
  const clock = fakeClock()
  const lim = new Limiter({ limits: only({ rpm: 0, tpm: 60_000 }), local: localStore(clock.now), now: clock.now, sleep: clock.sleep, reserve: 0, maxWaitMs: 10 * 60_000 })
  assert.equal((await lim.take('vertex', 'm', 45_000, 'waiting')).waitedMs, 0)
  const next = await lim.take('vertex', 'm', 30_000, 'waiting')   // 15K left: 15K more at 1K/s
  assert.ok(next.waitedMs >= 14_000 && next.waitedMs <= 16_000, `waited ${next.waitedMs}`)
  const huge = await lim.take('vertex', 'm', 500_000, 'waiting')
  assert.ok(huge.waitedMs <= 61_000, `waited ${huge.waitedMs}`)
})

test('bucketStep: background work leaves the reserve to people waiting', () => {
  const spec = { rpm: 10, tpm: 0 }
  // 3 requests left in a bucket of 10, reserve 30 %: a person waiting goes, background waits
  const s: BucketState = { r: 3, t: 0, at: 0 }
  assert.equal(bucketStep(s, spec, 1, 'waiting', 0.3, 0).waitMs, 0)
  assert.ok(bucketStep(s, spec, 1, 'background', 0.3, 0).waitMs > 0)
  // 5 left: background goes too
  assert.equal(bucketStep({ r: 5, t: 0, at: 0 }, spec, 1, 'background', 0.3, 0).waitMs, 0)
})

test('waiting work goes first inside one process: a background ask yields to a person who asked later', async () => {
  const clock = fakeClock()
  const lim = new Limiter({ limits: only({ rpm: 1, tpm: 0 }), local: localStore(clock.now), now: clock.now, sleep: clock.sleep, reserve: 0, pollMs: 1000 })
  await lim.take('vertex', 'm', 1, 'waiting')   // the bucket is now empty
  const order: string[] = []
  const bg = lim.take('vertex', 'm', 1, 'background').then(() => order.push('background'))
  await new Promise(r => setImmediate(r))
  const person = lim.take('vertex', 'm', 1, 'waiting').then(() => order.push('waiting'))
  await Promise.all([bg, person])
  assert.deepEqual(order, ['waiting', 'background'])
})

test('40 workers share one bucket in Redis: no more than the quota goes in a minute', async () => {
  const clock = fakeClock()
  const redis = fakeRedis(clock)
  const workers = Array.from({ length: 40 }, () => new Limiter({
    limits: only({ rpm: 30, tpm: 0 }), shared: redisStore(redis.client), local: localStore(clock.now), now: clock.now, sleep: clock.sleep, reserve: 0,
  }))
  // each worker asks once at the same moment: only 30 go now, the other 10 wait for the refill
  const started = clock.now()
  const results = await Promise.all(workers.map(w => w.take('vertex', 'gemini-2.5-flash', 1, 'waiting')))
  assert.equal(results.filter(r => r.waitedMs === 0).length, 30)
  assert.ok(results.every(r => r.via === 'shared'))
  // the last of the 10 got in about 10 refills (2 s each) later
  assert.ok(clock.now() - started >= 18_000, `${clock.now() - started} ms`)
  assert.equal(redis.data.size, 1)
})

test('Redis down: each copy uses a smaller local bucket, and goes back to Redis after a while', async () => {
  const clock = fakeClock()
  const redis = fakeRedis(clock)
  redis.setFail(true)
  const lim = new Limiter({
    limits: only({ rpm: 40, tpm: 0 }), shared: redisStore(redis.client), local: localStore(clock.now), localShare: 0.25,
    now: clock.now, sleep: clock.sleep, reserve: 0, retrySharedMs: 30_000,
  })
  const firstTen = []
  for (let i = 0; i < 10; i++) firstTen.push(await lim.take('vertex', 'm', 1, 'waiting'))
  assert.ok(firstTen.every(r => r.via === 'local' && r.waitedMs === 0))
  // the local bucket is a quarter (10): the 11th waits
  const eleventh = await lim.take('vertex', 'm', 1, 'waiting')
  assert.ok(eleventh.waitedMs > 0)
  const callsWhileDown = redis.calls()
  assert.equal(callsWhileDown, 1, 'Redis is not asked again on every request while it is down')
  // later, Redis is back: the next request goes through it again
  redis.setFail(false)
  clock.t += 31_000
  assert.equal((await lim.take('vertex', 'm', 1, 'waiting')).via, 'shared')
})

test('busy mode: a wait past the threshold sets the flag, which clears after the hold', async () => {
  const clock = fakeClock()
  const lim = new Limiter({
    limits: only({ rpm: 1, tpm: 0 }), local: localStore(clock.now), now: clock.now, sleep: clock.sleep, reserve: 0, busyWaitMs: 20_000, busyHoldMs: 60_000,
  })
  await lim.take('vertex', 'm', 1, 'waiting')
  assert.equal(lim.busy(), false)
  await lim.take('vertex', 'm', 1, 'waiting')   // waits ~60 s: past the 20 s threshold
  assert.equal(lim.busy(), true)
  clock.t += 61_000
  assert.equal(lim.busy(), false)
})

test('a wait longer than maxWaitMs goes anyway (slow, never stuck) and counts as busy', async () => {
  const clock = fakeClock()
  const lim = new Limiter({ limits: only({ rpm: 1, tpm: 0 }), local: localStore(clock.now), now: clock.now, sleep: clock.sleep, reserve: 0, maxWaitMs: 5_000, busyWaitMs: 1_000_000 })
  await lim.take('vertex', 'm', 1, 'waiting')
  const r = await lim.take('vertex', 'm', 1, 'waiting')
  assert.ok(r.waitedMs >= 5_000 && r.waitedMs < 10_000, `waited ${r.waitedMs}`)
  assert.equal(lim.busy(), true)
})

test('isBusy is false whenever AI_ROUTER is not on, even when marked', () => {
  resetAiLimiter()
  markBusy()
  assert.equal(isBusy({}), false)
  assert.equal(isBusy({ AI_ROUTER: 'on' }), true)
  resetAiLimiter()
  assert.equal(isBusy({ AI_ROUTER: 'on' }), false)
})

test('the process limiter: no REDIS_URL and no AI_LIMITS → no limit, no store', async () => {
  resetAiLimiter({})
  const r = await aiLimiter().take('vertex', 'gemini-2.5-flash', 1000, 'waiting')
  assert.deepEqual(r, { waitedMs: 0, via: 'none' })
  resetAiLimiter()
})

test('AI_LIMITS: per rung:model, per model, then "*"; junk = no limits', () => {
  const limits = parseLimits({ AI_LIMITS: JSON.stringify({ 'vertex:gemini-2.5-flash': { rpm: 100, tpm: 1000 }, 'gemini-2.5-flash': { rpm: 50 }, '*': { tpm: 7 } }) })
  assert.deepEqual(limits('vertex', 'gemini-2.5-flash'), { rpm: 100, tpm: 1000 })
  assert.deepEqual(limits('key', 'gemini-2.5-flash'), { rpm: 50, tpm: 0 })
  assert.deepEqual(limits('key', 'other'), { rpm: 0, tpm: 7 })
  assert.equal(parseLimits({ AI_LIMITS: 'not json' })('vertex', 'x'), null)
  assert.equal(parseLimits({})('vertex', 'x'), null)
  assert.equal(parseLimits({ AI_LIMITS: JSON.stringify({ x: { rpm: -5 } }) })('vertex', 'x'), null)
})

test('estimateTokens: text by length, pictures by count, plus the answer', () => {
  assert.equal(estimateTokens('a'.repeat(400)), 100 + 1000)
  assert.equal(estimateTokens('a'.repeat(400), 200), 300)
  assert.equal(estimateTokens([{ text: 'a'.repeat(40) }, { inlineData: { mimeType: 'image/jpeg', data: 'xx' } }], 0), 10 + 260)
  assert.equal(estimateTokens([{ inlineData: { mimeType: 'audio/wav', data: 'A'.repeat(400_000) } }], 0), 300)   // 300 KB of sound
})

// ── The small Redis client ──

test('RESP: commands are encoded as arrays of bulk strings', () => {
  assert.equal(encodeCommand(['SET', 'k', 12]).toString(), '*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$2\r\n12\r\n')
  assert.equal(encodeCommand(['ECHO', 'ಕನ್ನಡ']).toString(), `*2\r\n$4\r\nECHO\r\n$${Buffer.byteLength('ಕನ್ನಡ')}\r\nಕನ್ನಡ\r\n`)
})

test('RESP: every reply type, and a reply split anywhere waits for the rest', () => {
  const all = Buffer.from('+OK\r\n:42\r\n$5\r\nhello\r\n$-1\r\n*2\r\n:1\r\n$1\r\nx\r\n-ERR bad\r\n')
  const values: unknown[] = []
  let at = 0
  for (;;) {
    const got = parseReply(all, at)
    if (!got) break
    values.push(got.value)
    at = got.next
  }
  assert.deepEqual(values.slice(0, 5), ['OK', 42, 'hello', null, [1, 'x']])
  assert.ok(values[5] instanceof Error && /ERR bad/.test((values[5] as Error).message))
  for (let cut = 1; cut < 5; cut++) assert.equal(parseReply(all.subarray(0, cut), 0), null)
  assert.deepEqual(parseReply(all.subarray(0, 5), 0), { value: 'OK', next: 5 })
  assert.equal(parseReply(Buffer.from('$5\r\nhel'), 0), null)
  assert.equal(parseReply(Buffer.from('*2\r\n:1\r\n'), 0), null)
})

/** A tiny local RESP server (this machine only): AUTH, SELECT, EVAL answered with a number, anything else an error */
async function fakeRespServer(opts: { password?: string } = {}) {
  const seen: string[][] = []
  const server = createServer(sock => {
    let buf = Buffer.alloc(0)
    let authed = !opts.password
    sock.on('data', d => {
      buf = Buffer.concat([buf, d])
      for (;;) {
        const got = parseReply(buf, 0)
        if (!got) break
        buf = buf.subarray(got.next)
        const cmd = (got.value as unknown[]).map(String)
        seen.push(cmd)
        const name = cmd[0].toUpperCase()
        if (name === 'AUTH') { authed = cmd[cmd.length - 1] === opts.password; sock.write(authed ? '+OK\r\n' : '-WRONGPASS bad\r\n') }
        else if (!authed) sock.write('-NOAUTH Authentication required.\r\n')
        else if (name === 'SELECT') sock.write('+OK\r\n')
        else if (name === 'EVAL') sock.write(`:${Number(cmd[4]) + 1}\r\n`)   // EVAL script numkeys key arg
        else sock.write('-ERR unknown command\r\n')
      }
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return { port, seen, close: () => new Promise<void>(r => server.close(() => r())) }
}

test('RespClient: logs in, picks the database, sends EVAL and reads the answer; many at once stay in order', async () => {
  const srv = await fakeRespServer({ password: 's3cret' })
  const client = new RespClient(`redis://default:s3cret@127.0.0.1:${srv.port}/2`)
  try {
    const answers = await Promise.all([1, 2, 3].map(n => client.eval('return 1', ['k'], [n * 10])))
    assert.deepEqual(answers, [11, 21, 31])
    assert.deepEqual(srv.seen[0], ['AUTH', 'default', 's3cret'])
    assert.deepEqual(srv.seen[1], ['SELECT', '2'])
    await assert.rejects(client.command(['NOPE']), /unknown command/)
  } finally {
    client.close()
    await srv.close()
  }
})

test('RespClient: a server that is not there fails fast (the limiter then uses its local bucket)', async () => {
  const srv = await fakeRespServer()
  await srv.close()
  const client = new RespClient(`redis://127.0.0.1:${srv.port}`, { timeoutMs: 500 })
  const t = Date.now()
  await assert.rejects(client.eval('return 1', ['k'], [1]))
  assert.ok(Date.now() - t < 2000)
  client.close()
})

test('the Lua script does the same sum as bucketStep (same names, reserve only for background)', () => {
  // (no Redis on this machine to run it: check its shape so the two stay in step)
  for (const bit of ["redis.call('TIME')", 'HMGET', 'HSET', 'PEXPIRE', 'reserve', 'math.ceil', '60000']) assert.ok(BUCKET_LUA.includes(bit), bit)
})

test('the class of a call: withAiClass, else AI_DEFAULT_CLASS=background, else waiting', async () => {
  const { aiClassNow, withAiClass } = await import('./limiter.js')
  assert.equal(aiClassNow({}), 'waiting')
  assert.equal(aiClassNow({ AI_DEFAULT_CLASS: 'background' }), 'background')
  assert.equal(aiClassNow({ AI_DEFAULT_CLASS: 'junk' }), 'waiting')
  assert.equal(await withAiClass('background', async () => aiClassNow({})), 'background')
  assert.equal(await withAiClass('waiting', async () => aiClassNow({ AI_DEFAULT_CLASS: 'background' })), 'waiting')
})
