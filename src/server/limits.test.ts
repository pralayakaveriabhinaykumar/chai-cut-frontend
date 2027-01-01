import test from 'node:test'
import assert from 'node:assert/strict'
import { RespClient, type RedisLike } from '@/lib/ai/limiter'
import { Limits } from './limits'

const THREE = { max: 3, windowMs: 60_000 }
const T = 1_000_000

/** What SLIDE_LUA does, on one map shared by every copy (the script itself: the last test, with a real Redis) */
function fakeRedis() {
  const sets = new Map<string, number[]>()
  const r = { down: false, calls: 0 }
  const client: RedisLike = {
    async eval(_s, [key], args) {
      r.calls++
      if (r.down) throw new Error('ECONNREFUSED')
      const [now, win, max, n] = args.map(Number)
      const have = (sets.get(key) ?? []).filter(t => t > now - win)
      sets.set(key, have)
      if (have.length + n > max) return Math.max(1, (have[0] ?? now) + win - now)
      for (let i = 0; i < n; i++) have.push(now)
      return 0
    },
  }
  return { client, r }
}

test('one copy: so many in a window, each person on their own', async () => {
  const l = new Limits()
  const go = (who: string, at = T) => l.allow('x', who, THREE, 1, at)
  assert.deepEqual([await go('a'), await go('a'), await go('a'), await go('a'), await go('b')], [true, true, true, false, true])
  assert.equal(await l.wait('x', 'a', THREE, 1, T + 10_000), 50_000)
  assert.equal(await go('a', T + 60_001), true)
  // (several at once: all or none)
  assert.equal(await l.allow('y', 'a', THREE, 2, T), true)
  assert.equal(await l.allow('y', 'a', THREE, 2, T), false)
  assert.equal(await l.allow('y', 'a', THREE, 1, T), true)
})

test('two copies count together', async () => {
  const { client } = fakeRedis()
  const copies = [new Limits(client), new Limits(client)]
  const got = await Promise.all(Array.from({ length: 10 }, (_, i) => copies[i % 2].allow('x', 'a', THREE, 1, T)))
  assert.equal(got.filter(Boolean).length, 3)
})

test('Redis down: half the number in each copy, and Redis is asked again after 30 s', async () => {
  const { client, r } = fakeRedis()
  const l = new Limits(client), ten = { max: 10, windowMs: 60_000 }
  r.down = true
  let n = 0
  while (await l.allow('x', 'a', ten, 1, T)) n++
  assert.deepEqual([n, r.calls], [5, 1])
  // (something allowed once in a while is still allowed once)
  assert.equal(await l.allow('y', 'a', { max: 1, windowMs: 20_000 }, 1, T), true)
  r.down = false
  assert.equal(await l.allow('x', 'a', ten, 1, T + 31_000), true)
  assert.equal(r.calls, 2)
})

test('the script in a real Redis', { skip: !process.env.TEST_REDIS_URL }, async () => {
  const a = new RespClient(process.env.TEST_REDIS_URL!), b = new RespClient(process.env.TEST_REDIS_URL!)
  const copies = [new Limits(a), new Limits(b)], who = crypto.randomUUID(), at = Date.now()
  const got = await Promise.all(Array.from({ length: 10 }, (_, i) => copies[i % 2].allow('x', who, THREE, 1, at)))
  assert.equal(got.filter(Boolean).length, 3)
  assert.equal(await copies[0].wait('x', who, THREE, 1, at + 10_000), 50_000)
  assert.equal(await copies[1].allow('x', who, THREE, 3, at + 60_001), true)
  a.close(); b.close()
})
