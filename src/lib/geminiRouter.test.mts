import { test } from 'node:test'
import assert from 'node:assert/strict'

// The AI router inside askGemini (spec 015 T090/T091): a fake Google (no network). AI_ROUTER unset = today's path.
process.env.GOOGLE_CLOUD_PROJECT = 'test-project'
process.env.GOOGLE_CREDENTIALS_JSON = JSON.stringify({ type: 'authorized_user', client_id: 'c', client_secret: 's', refresh_token: 'r' })
delete process.env.GEMINI_API_KEY
delete process.env.GEMINI_FIRST
delete process.env.AI_ROUTER
delete process.env.VERTEX_PRIORITY
const { askGemini, GeminiError } = await import('./gemini.ts')
const { resetAiLimiter, isBusy } = await import('./ai/limiter.ts')

type Sent = { via: 'key' | 'vertex'; priority: boolean }
const isPriority = (h: Record<string, string> | undefined) => h?.['X-Vertex-AI-LLM-Shared-Request-Type'] === 'priority'
const vertexAnswer = (text: string, trafficType = 'ON_DEMAND') => new Response(JSON.stringify({
  candidates: [{ content: { parts: [{ text }] } }],
  usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, trafficType },
}), { status: 200 })
const keyAnswer = (text: string) => new Response(JSON.stringify({
  steps: [{ type: 'model_output', content: [{ type: 'text', text }] }], usage: { total_input_tokens: 10, total_output_tokens: 5 },
}), { status: 200 })
const busy = () => new Response('busy', { status: 429 })

/** Fakes Google: the login, then each request (key or Vertex) through `reply` */
function fake(reply: (s: Sent, n: number) => Response | Promise<Response>): Sent[] {
  const sent: Sent[] = []
  globalThis.fetch = (async (url: string, init: { headers?: Record<string, string> }) => {
    if (String(url).includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 })
    const s: Sent = { via: String(url).includes('/interactions') ? 'key' : 'vertex', priority: isPriority(init.headers) }
    sent.push(s)
    return reply(s, sent.length)
  }) as typeof fetch
  return sent
}

/** Runs `fn` with these env values set, then puts the env back and starts the limiter again */
async function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const old: Record<string, string | undefined> = {}
  for (const k of Object.keys(env)) { old[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k] }
  resetAiLimiter()
  try { return await fn() } finally {
    for (const k of Object.keys(old)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k] }
    resetAiLimiter()
  }
}

test('AI_ROUTER unset: the limiter is never asked (a 1-a-minute limit set, three calls go at once, no busy mode)', async () => {
  await withEnv({ AI_ROUTER: undefined, AI_LIMITS: JSON.stringify({ '*': { rpm: 1 } }), AI_LIMIT_MAX_WAIT_MS: '0' }, async () => {
    const sent = fake(() => vertexAnswer('ok'))
    for (let i = 0; i < 3; i++) assert.equal(await askGemini('q', { model: 'gemini-2.5-flash' }), 'ok')
    assert.deepEqual(sent, [{ via: 'vertex', priority: false }, { via: 'vertex', priority: false }, { via: 'vertex', priority: false }])
    assert.equal(isBusy(), false)
  })
})

test('AI_ROUTER unset: a busy Vertex goes as priority on the next try, as today', async () => {
  await withEnv({ AI_ROUTER: undefined }, async () => {
    const sent = fake(s => s.priority ? vertexAnswer('fast', 'ON_DEMAND_PRIORITY') : busy())
    assert.equal(await askGemini('q', { model: 'gemini-2.5-flash' }), 'fast')
    assert.deepEqual(sent.map(s => s.priority), [false, true])
  })
})

test('AI_ROUTER=on, no 429: one request on the first rung, without priority (the same request as today)', async () => {
  await withEnv({ AI_ROUTER: 'on' }, async () => {
    const sent = fake(() => vertexAnswer('ok'))
    const used: string[] = []
    assert.equal(await askGemini('q', { model: 'gemini-2.5-flash', task: 'moments', onUsage: u => used.push(u.model) }), 'ok')
    assert.deepEqual(sent, [{ via: 'vertex', priority: false }])
    assert.deepEqual(used, ['gemini-2.5-flash'])
  })
})

test('AI_ROUTER=on: a 429 on Vertex steps to the Priority rung at once; usage recorded as priority', async () => {
  await withEnv({ AI_ROUTER: 'on' }, async () => {
    const sent = fake(s => s.priority ? vertexAnswer('fast', 'ON_DEMAND_PRIORITY') : busy())
    const used: string[] = []
    const t = Date.now()
    assert.equal(await askGemini('q', { model: 'gemini-2.5-flash', onUsage: u => used.push(u.model) }), 'fast')
    assert.deepEqual(sent.map(s => s.priority), [false, true])
    assert.ok(Date.now() - t < 1500, 'no wait before the next rung')
    assert.deepEqual(used, ['gemini-2.5-flash:priority'])
  })
})

test('AI_ROUTER=on, GEMINI_FIRST=key: a busy key steps to Vertex, and the key rests for the next call', async () => {
  await withEnv({ AI_ROUTER: 'on', GEMINI_API_KEY: 'k', GEMINI_FIRST: 'key' }, async () => {
    const sent = fake(s => s.via === 'key' ? busy() : vertexAnswer('vertex'))
    assert.equal(await askGemini('q'), 'vertex')
    assert.deepEqual(sent.map(s => s.via), ['key', 'key', 'vertex'])   // (the key path's own one retry, as today)
    const again = fake(s => s.via === 'key' ? keyAnswer('key') : vertexAnswer('vertex'))
    assert.equal(await askGemini('q'), 'vertex')
    assert.deepEqual(again.map(s => s.via), ['vertex'])
  })
})

test('AI_ROUTER=on: a bad request (400) is thrown at once, no other rung tried', async () => {
  await withEnv({ AI_ROUTER: 'on' }, async () => {
    const sent = fake(() => new Response('bad', { status: 400 }))
    await assert.rejects(askGemini('q', { model: 'gemini-2.5-flash' }), (e: unknown) => e instanceof GeminiError && e.status === 400)
    assert.equal(sent.length, 1)
  })
})

test('AI_ROUTER=on: a model that refuses Priority (400 on the priority rung) is skipped there from then on', async () => {
  await withEnv({ AI_ROUTER: 'on', AI_ROUTER_ROUNDS: '2', AI_ROUTER_DELAY_MS: '1' }, async () => {
    const sent = fake((s, n) => s.priority ? new Response('no priority here', { status: 400 }) : n === 1 ? busy() : vertexAnswer('ok'))
    assert.equal(await askGemini('q', { model: 'gemini-router-nopri' }), 'ok')
    assert.deepEqual(sent.map(s => s.priority), [false, true, false])
    const again = fake((_s, n) => n === 1 ? busy() : vertexAnswer('ok'))
    assert.equal(await askGemini('q', { model: 'gemini-router-nopri' }), 'ok')
    assert.deepEqual(again.map(s => s.priority), [false, false])
  })
})

test('AI_ROUTER=on: every rung busy every round → the 429 is thrown and busy mode is on', async () => {
  await withEnv({ AI_ROUTER: 'on', AI_ROUTER_ROUNDS: '2', AI_ROUTER_DELAY_MS: '1' }, async () => {
    const sent = fake(() => busy())
    assert.equal(isBusy(), false)
    await assert.rejects(askGemini('q', { model: 'gemini-2.5-flash' }), (e: unknown) => e instanceof GeminiError && e.status === 429)
    assert.deepEqual(sent.map(s => s.priority), [false, true, false, true])
    assert.equal(isBusy(), true)
  })
})

test('AI_ROUTER=on: a dropped connection on Vertex steps to the next rung', async () => {
  await withEnv({ AI_ROUTER: 'on' }, async () => {
    const sent = fake(s => {
      if (!s.priority) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
      return vertexAnswer('ok')
    })
    assert.equal(await askGemini('q', { model: 'gemini-2.5-flash' }), 'ok')
    assert.deepEqual(sent.map(s => s.priority), [false, true])
  })
})

test('AI_ROUTER=on: every request takes from the shared limiter first (over the limit → busy mode)', async () => {
  await withEnv({ AI_ROUTER: 'on', AI_LIMITS: JSON.stringify({ '*': { rpm: 1 } }), AI_LIMIT_MAX_WAIT_MS: '0' }, async () => {
    fake(() => vertexAnswer('ok'))
    assert.equal(await askGemini('q', { model: 'gemini-2.5-flash' }), 'ok')
    assert.equal(isBusy(), false)
    assert.equal(await askGemini('q', { model: 'gemini-2.5-flash' }), 'ok')   // (a wait past the cap goes anyway: never stuck)
    assert.equal(isBusy(), true)
  })
})
