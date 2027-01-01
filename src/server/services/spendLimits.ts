import { istDayStart } from '@/lib/aiLimits'
import { mustBeOn } from '@/server/switches'

/**
 * Spec 015 T042: a daily ₹ limit per person, by plan, checked where paid jobs are made (Make my clips, Pro edit,
 * exports, hooks). SPEND_LIMITS=on turns it on; unset (default) = no query, nothing refused (today).
 * Spend today (since midnight IST) = what the person's AI calls cost (ai_usage, dollars × SPEND_USD_INR) + the
 * non-AI part of their finished jobs (job_costs ₹ minus that job's ai_usage, never below 0) when job_costs exists.
 * Over the limit → refused with SPEND_LIMIT_MESSAGE (429) and one alert a day for that person (teamAlert.ts).
 * A failing check never blocks a job: the limit is a safety net, the credits still decide.
 *
 * With SPEND_GUARD=on, a feature the worker's spend guard paused (spend_guard row, worker lib/spendGuard.ts) is
 * refused here too, before anything is charged.
 */
export type PaidFeature = 'make_clips' | 'pro_edit' | 'export' | 'make_hook'

export const SPEND_LIMIT_MESSAGE = "Today's limit is reached; it resets at midnight IST."
export const PAUSED_MESSAGE = 'This feature is paused for a safety check (its costs jumped). Please try again a little later.'

/**
 * OWNER: placeholder values — the most a person's day may cost us (₹, our cost, not credits), per plan.
 * SPEND_LIMITS_INR="starter:500,creator:1500" overrides any of them without a deploy. Unlimited (testing) still has one.
 */
export const DAILY_LIMIT_INR: Record<string, number> = {
  free: 25, trial: 100, starter: 300, creator: 800, agency: 1500, unlimited: 5000,
}
/** OWNER: placeholder exchange rate for ai_usage's dollars (SPEND_USD_INR) */
export const DEFAULT_USD_INR = 88

type Env = Record<string, string | undefined>
export const spendLimitsOn = (env: Env = process.env) => env.SPEND_LIMITS === 'on'
export const spendGuardOn = (env: Env = process.env) => env.SPEND_GUARD === 'on'

export function dailyLimitInr(plan: string, env: Env = process.env): number {
  for (const part of (env.SPEND_LIMITS_INR ?? '').split(',')) {
    const [name, v] = part.split(':').map(s => s.trim())
    if (name === plan && Number(v) > 0) return Number(v)
  }
  return DAILY_LIMIT_INR[plan] ?? DAILY_LIMIT_INR.free
}

export interface SpendDeps {
  env: Env
  planOf: (userId: string) => Promise<string>
  spendToday: (userId: string, since: Date) => Promise<number>
  pausedFeature: (feature: PaidFeature) => Promise<boolean>
  alert: (text: string) => Promise<void>
}

const fail = (message: string, status: number) => Object.assign(new Error(message), { status, expose: true })
const alerted = new Set<string>()

/** Before a paid job is made: throws (expose: true) when it must not be; returns at once with both of the env's switches off and the feature on (server/switches.ts) */
export async function checkBeforePaidJob(userId: string, feature: PaidFeature, deps?: SpendDeps): Promise<void> {
  if (!deps) await mustBeOn(feature)
  const env = deps?.env ?? process.env
  const limits = spendLimitsOn(env), guard = spendGuardOn(env)
  if (!limits && !guard) return
  const d = deps ?? realDeps()
  if (guard && await d.pausedFeature(feature).catch(() => false)) throw fail(PAUSED_MESSAGE, 503)
  if (!limits) return
  let over: { spent: number; limit: number; plan: string } | null = null
  try {
    const plan = await d.planOf(userId)
    const limit = dailyLimitInr(plan, env)
    const since = istDayStart()
    const spent = await d.spendToday(userId, since)
    if (spent >= limit) over = { spent, limit, plan }
    const key = `${userId}:${since.getTime()}`
    if (over && !alerted.has(key)) {
      alerted.add(key)
      void d.alert(`A person reached the daily spend limit: user ${userId} (${plan}), ₹${Math.round(spent)} of ₹${limit} today; ${feature} refused until midnight IST`).catch(() => {})
    }
  } catch (e) {
    console.warn('[spend] daily limit not checked:', e instanceof Error ? e.message : e)
    return
  }
  if (over) throw fail(SPEND_LIMIT_MESSAGE, 429)
}

let jobCostsKnown: { at: number; exists: boolean } | null = null

function realDeps(): SpendDeps {
  const env = process.env
  const rate = Number(env.SPEND_USD_INR) > 0 ? Number(env.SPEND_USD_INR) : DEFAULT_USD_INR
  return {
    env,
    planOf: async userId => (await import('./quota')).getUserPlan(userId),
    spendToday: async (userId, since) => {
      const { default: sql } = await import('@/lib/db')
      const [ai] = await sql<{ inr: number | null }[]>`
        SELECT COALESCE(SUM(cost_micro_usd), 0)::float8 / 1e6 * ${rate} AS inr FROM ai_usage WHERE user_id = ${userId} AND created_at >= ${since}`
      let total = Number(ai?.inr ?? 0)
      if (!jobCostsKnown || Date.now() - jobCostsKnown.at > 10 * 60_000) {
        const [r] = await sql<{ exists: boolean }[]>`SELECT to_regclass('public.job_costs') IS NOT NULL AS exists`
        jobCostsKnown = { at: Date.now(), exists: !!r?.exists }
      }
      if (jobCostsKnown.exists) {
        const [jc] = await sql<{ inr: number | null }[]>`
          WITH jc AS (SELECT job_id, inr FROM job_costs WHERE user_id = ${userId} AND at >= ${since} AND inr IS NOT NULL),
          ai AS (
            SELECT job_id, SUM(cost_micro_usd)::float8 / 1e6 * ${rate} AS inr FROM ai_usage
            WHERE user_id = ${userId} AND job_id IN (SELECT job_id FROM jc WHERE job_id IS NOT NULL) GROUP BY job_id
          )
          SELECT COALESCE(SUM(GREATEST(0, jc.inr - COALESCE(ai.inr, 0))), 0)::float8 AS inr FROM jc LEFT JOIN ai ON ai.job_id = jc.job_id`
        total += Number(jc?.inr ?? 0)
      }
      return total
    },
    pausedFeature: async feature => {
      const { default: sql } = await import('@/lib/db')
      const [r] = await sql`SELECT 1 FROM spend_guard WHERE feature = ${feature}`
      return !!r
    },
    alert: async text => (await import('./teamAlert')).alertTeam(text),
  }
}
