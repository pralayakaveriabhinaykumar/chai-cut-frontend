import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { runningJobs } from '@/modules/appApi/jobs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Everything still being made for them, in one light answer, and when to ask again */
export async function GET(req: NextRequest) {
  try {
    return ok(CONTRACT.jobs.GET, await runningJobs((await requireAppUser(req)).id))
  } catch (e) { return fail(e) }
}
