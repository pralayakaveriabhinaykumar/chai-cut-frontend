import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { plan } from '@/modules/appApi/subedit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }

/** The clip planned with the person's choices: the planner never leaves our server (Khusheel, 27 Dec 2026) */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT['clips/[clipId]/subedit/plan'].POST, await plan(user.id, (await params).clipId, await req.json().catch(() => null)) as never)
  } catch (e) { return fail(e) }
}
