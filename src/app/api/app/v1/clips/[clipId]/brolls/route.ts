import type { NextRequest } from 'next/server'
import { CONTRACT, BrollsBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { brolls, leftOut } from '@/modules/appApi/brolls'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// (two asks of the AI and the searches: about 15 to 30 s)
export const maxDuration = 120

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/brolls']

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.GET, await leftOut(user.id, clipId))
  } catch (e) { return fail(e) }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.POST, await brolls(user.id, clipId, await body(req, BrollsBody)))
  } catch (e) { return fail(e) }
}
