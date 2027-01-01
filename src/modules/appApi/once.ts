import type { NextRequest } from 'next/server'
import sql from '@/lib/db'
import { logError } from '@/server/log'

/**
 * One tap, one action. The app gives each tap on a paid or sending button its own key (the Idempotency-Key header) and
 * sends the same key when it asks again because the answer was lost: the action runs once, and the same key gets the same
 * answer. A tap that failed is forgotten, so the same button can be pressed again. One whose server stopped half-way is
 * never run again, as its charge may have gone through: the app makes a new key after 2 minutes, and sees what happened. No key (the app before 1.2): as before,
 * with only each service's own guard.
 */
let ready: Promise<void> | null = null
function ensureTaps(): Promise<void> {
  // (one server copy at a time: two making it at once fail)
  ready ??= sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('app_taps'))`
    await tx`
      CREATE TABLE IF NOT EXISTS app_taps (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        what TEXT NOT NULL,
        done BOOLEAN NOT NULL DEFAULT false,
        result JSONB,
        at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, key)
      )`
  }).then(() => undefined).catch(e => { ready = null; throw e })
  return ready
}

const err = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code })
/** How long a second press waits for the first one's answer */
const WAIT_MS = 20_000
const STEP_MS = 250

/** `what`: the action and its target ("export:CLIP"). `fn`'s answer is kept: ids only, never signed links */
export async function once<T>(req: NextRequest, userId: string, what: string, fn: () => Promise<T>, waitMs = WAIT_MS): Promise<T> {
  const key = req.headers.get('idempotency-key')
  if (!key) return fn()
  if (!/^[\w-]{8,80}$/.test(key)) throw err(400, 'bad_request', 'Invalid request')
  await ensureTaps()
  for (let waited = 0; waited <= waitMs; waited += STEP_MS) {
    const [mine] = await sql`
      INSERT INTO app_taps (user_id, key, what) VALUES (${userId}, ${key}, ${what})
      ON CONFLICT (user_id, key) DO NOTHING RETURNING key`
    if (mine) {
      let result: T
      try {
        result = await fn()
      } catch (e) {
        await sql`DELETE FROM app_taps WHERE user_id = ${userId} AND key = ${key}`.catch(() => {})
        throw e
      }
      // (never fails the action that just worked)
      await sql`UPDATE app_taps SET done = true, result = ${sql.json((result ?? null) as never)} WHERE user_id = ${userId} AND key = ${key}`
        .catch(e => logError('app-api: a tap could not be kept', e))
      sql`DELETE FROM app_taps WHERE user_id = ${userId} AND at < now() - interval '2 days'`.catch(() => {})
      return result
    }
    const [tap] = await sql<{ what: string; done: boolean; result: T }[]>`SELECT what, done, result FROM app_taps WHERE user_id = ${userId} AND key = ${key}`
    if (tap && tap.what !== what) throw err(409, 'key_reused', 'Something went wrong. Please try again.')
    if (tap?.done) return tap.result
    await new Promise(r => setTimeout(r, STEP_MS))
  }
  throw err(409, 'still_working', 'Still working on it. Give it a moment.')
}
