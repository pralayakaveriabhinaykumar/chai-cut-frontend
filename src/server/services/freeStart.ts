import sql from '@/lib/db'
import { TRIAL_DAYS } from '@/lib/credits'

// A free start (user, 2026-12-22, for the App Store review of the phone app, which runs on QA): with
// FREE_START=trial, an account with no plan counts as on the Trial for its first TRIAL_DAYS days, so someone
// who signs up in the app can try it (2 uploads, 30 minutes of video, 3 clips a run) without buying anything.
// Nothing is written: switching it off ends it. Meant for QA only (live sells the Trial pack instead).

export const freeStartOn = (env: Record<string, string | undefined> = process.env) => (env.FREE_START ?? '').trim().toLowerCase() === 'trial'

/** The plan in force with the free start: 'trial' for a new account with no plan, else the plan as it was */
export function withFreeStart(plan: string, on: boolean, createdAt: Date | null, now = new Date()): string {
  if (!on || plan !== 'free' || !createdAt) return plan
  return now.getTime() - createdAt.getTime() < TRIAL_DAYS * 86_400_000 ? 'trial' : plan
}

/** For a user with no plan (others are never looked up) */
export async function freeStartPlan(userId: string, plan: string): Promise<string> {
  if (!freeStartOn() || plan !== 'free') return plan
  const [u] = await sql<{ created_at: Date | null }[]>`SELECT created_at FROM users WHERE id = ${userId}`
  return withFreeStart(plan, true, u?.created_at ? new Date(u.created_at) : null)
}
