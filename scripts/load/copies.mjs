/**
 * Several copies of the built site behind a balancer that picks one at random, as Railway does, with one killed in the middle
 * (plan task 3.2). Nobody may be signed out, nothing may be lost or made twice. Only against a throwaway local database.
 *   npm run build, then DATABASE_URL=postgresql://postgres@127.0.0.1:5439/rp DB_SSL=off AUTH_SECRET=… node scripts/load/copies.mjs
 *   A crowd (task 3.9): PEOPLE=1000 SECONDS=110 PACE=5000 ARRIVE=45 P95=300: each asks about every 5 s, as the app does; 95% of
 *   answers under 300 ms, counted once all are in, with the copy killed half-way after that.
 *   COPIES=3 PEOPLE=40 SECONDS=40; BREAK=1 (one copy has another secret) or BREAK=lose (what is saved goes) must FAIL
 */
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'

const url = new URL(process.env.DATABASE_URL)
if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('only a local database')
const COPIES = +(process.env.COPIES ?? 3), PEOPLE = +(process.env.PEOPLE ?? 40), SECONDS = +(process.env.SECONDS ?? 40), FIRST = 3301
const PACE = +(process.env.PACE ?? 450), ARRIVE = +(process.env.ARRIVE ?? 30), P95 = +(process.env.P95 ?? 0), IN = (PEOPLE * ARRIVE) / 1000
const pause = () => sleep(PACE * (0.5 + Math.random()))
const sql = postgres(url.href, { max: 3, onnotice: () => {} })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tag = `load-${Date.now()}`, FROM = 'new@x.test', PASSWORD = 'Good-Pass-123!'

const start = i => {
  const p = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(FIRST + i)], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...(process.env.BREAK === '1' && i === 2 ? { AUTH_SECRET: 'another-copy-another-secret-000000' } : {}), AUTH_TRUST_HOST: 'true', AUTH_URL: `http://127.0.0.1:${FIRST + i}`, FILE_SWEEP: 'off', VIDEO_EXPIRY: 'off', PUSH_SWEEP: 'off' } })
  p.errors = ''; p.stderr.on('data', d => { p.errors = (p.errors + d).slice(-4000) })
  p.on('exit', () => { p.gone = true })
  return p
}
const kill = p => { if (!p.gone) try { process.platform === 'win32' ? execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }) : p.kill('SIGKILL') } catch { /* gone already */ } }
const up = async i => { for (let n = 0; n < 150; n++) { try { if ((await fetch(`http://127.0.0.1:${FIRST + i}/api/app/v1/health`)).ok) return } catch { /* not yet */ } await sleep(200) } throw new Error(`copy ${i} did not start`) }

const copies = Array.from({ length: COPIES }, (_, i) => start(i))
const live = new Set(copies.keys())   // (what the balancer believes: it learns of a dead copy 2 s late)
const n = { asked: 0, cut: 0, signedOut: 0, failed: 0, kits: 0, lost: 0, unsure: 0, renewed: 0 }, times = [], why = new Map(), byCopy = Array(COPIES).fill(0)
let peak = 0, counting = false

async function ask(path, o = {}) {
  const ids = [...live], i = ids[Math.floor(Math.random() * ids.length)], t = performance.now()
  n.asked++; byCopy[i]++
  try {
    const r = await fetch(`http://127.0.0.1:${FIRST + i}/api/app/v1/${path}`, { ...o, headers: { 'content-type': 'application/json', ...o.headers }, signal: AbortSignal.timeout(30_000) })
    const body = await r.json().catch(() => null)
    if (counting) times.push(performance.now() - t)
    return { status: r.status, body }
  } catch { n.cut++; return { status: 0 } }
}
/** As the phone does: the same request again, with the same key, when no answer came */
async function sure(path, o) { for (let k = 0; k < 6; k++) { const r = await ask(path, o); if (r.status && r.status < 500) return r; await sleep(300 * (k + 1)) } return { status: 0 } }
const bad = (what, r) => { n.failed++; const k = `${what} ${r.status} ${r.body?.code ?? ''}`; why.set(k, (why.get(k) ?? 0) + 1) }

async function person(k, end) {
  const email = `${tag}-${k}@x.test`
  const s = await sure('auth/password', { method: 'POST', headers: { 'x-forwarded-for': `10.0.${k >> 8}.${k & 255}` }, body: JSON.stringify({ email, password: PASSWORD, platform: 'android' }) })
  if (s.status !== 200) return bad('sign in', s)
  let { accessToken, refreshToken } = s.body
  for (let round = 0; performance.now() < end; round++) {
    const auth = { authorization: `Bearer ${accessToken}` }
    for (const path of ['me', 'videos', 'clips']) { const r = await sure(path, { headers: auth }); if (r.status === 401) n.signedOut++; else if (r.status !== 200) bad(path, r); await pause() }
    if (performance.now() >= end) break
    const made = await sure('brand-kits', { method: 'POST', headers: { ...auth, 'idempotency-key': randomUUID() }, body: JSON.stringify({ name: `${tag} ${round}` }) })
    if (made.status === 200) {
      n.kits++
      // (what was answered as saved is there, whichever copy is asked)
      const path = `brand-kits/${made.body.kit.id}`, back = await sure('brand-kits', { headers: auth })
      if (!back.body?.kits?.some(k => k.id === made.body.kit.id)) { n.lost++; bad('kit gone', back) }
      const cuts = n.cut, d = await sure(path, { method: 'DELETE', headers: auth })
      if (d.status !== 200 && !(d.status === 404 && n.cut > cuts)) bad('delete kit', d)   // (404: deleted by the try whose answer was cut)
    }
    else if (made.body?.code === 'still_working') n.unsure++   // (its copy died half-way: never run again with this key)
    else bad('new kit', made)
    if (round % 3 === 2) {
      const r = await sure('auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken, attempt: randomUUID() }) })
      if (r.status === 200) { ({ accessToken, refreshToken } = r.body); n.renewed++ } else { n.signedOut++; return bad('renew', r) }
    }
  }
}

let code = 1
try {
  await sql`INSERT INTO users (email, password_hash, name, "emailVerified") SELECT ${tag} || '-' || i || '@x.test', password_hash, 'Load', now() FROM users, generate_series(0, ${PEOPLE - 1}::int) i WHERE email = ${FROM}`
  // (an account as people have it: a few videos, their clips)
  await sql`INSERT INTO videos (user_id, source_type, title, status, duration_ms) SELECT id, 'upload', 'Load ' || v, 'ready', 600000 FROM users, generate_series(1, 4) v WHERE email LIKE ${tag + '%'}`
  await sql`INSERT INTO clips (video_id, start_ms, end_ms, title) SELECT v.id, c * 1000, c * 1000 + 30000, 'Clip ' || c FROM videos v JOIN users u ON u.id = v.user_id, generate_series(1, 6) c WHERE u.email LIKE ${tag + '%'}`
  await sql`ANALYZE users, videos, clips`
  await Promise.all(copies.map((_, i) => up(i)))
  if (process.env.BREAK === 'lose') setInterval(() => { sql`DELETE FROM brand_kits WHERE user_id IN (SELECT id FROM users WHERE email LIKE ${tag + '%'})`.catch(() => {}) }, 2).unref()
  const watch = setInterval(async () => { const [r] = await sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`.catch(() => [{ n: 0 }]); peak = Math.max(peak, r.n) }, 500)
  const end = performance.now() + SECONDS * 1000
  const all = Promise.all(Array.from({ length: PEOPLE }, (_, k) => sleep(k * ARRIVE).then(() => person(k, end))))
  await sleep(IN * 1000); counting = true
  await sleep(Math.max(0, SECONDS - IN) * 500)
  if (COPIES > 1) { kill(copies[1]); setTimeout(() => live.delete(1), 2000) }
  await all; clearInterval(watch)
  const left = (await sql`SELECT count(*)::int AS n FROM brand_kits WHERE user_id IN (SELECT id FROM users WHERE email LIKE ${tag + '%'})`)[0].n
  times.sort((a, b) => a - b)
  const at = q => Math.round(times[Math.floor(times.length * q)] ?? 0)
  console.log({ ...n, byCopy, kitsLeft: left, middleMs: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99), timed: times.length, aSecond: Math.round(times.length / Math.max(1, SECONDS - IN)), mostConnections: peak, why: Object.fromEntries(why) })
  const slow = P95 > 0 && at(0.95) > P95
  if (slow) console.log(`95% took up to ${at(0.95)} ms, more than ${P95}`)
  const ok = !slow && !n.signedOut && !n.failed && left <= n.unsure && n.cut > 0 === COPIES > 1
  console.log(ok ? 'PASS' : 'FAIL'); code = ok ? 0 : 1
} catch (e) { console.error(e, copies.map(c => c.errors).join('\n').slice(-1500)) } finally {
  copies.forEach(kill)
  await sql`DELETE FROM users WHERE email LIKE ${tag + '%'}`.catch(e => console.warn('left behind:', e.message))
  await sql.end({ timeout: 2 })
  process.exit(code)
}
