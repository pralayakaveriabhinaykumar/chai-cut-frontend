import type { NextRequest } from 'next/server'
import { CONTRACT, BrollFeedbackBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { told } from '@/modules/appApi/brolls'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/brolls/feedback']

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.POST, await told(user.id, clipId, await body(req, BrollFeedbackBody)))
  } catch (e) { return fail(e) }
}
