import type { NextRequest } from 'next/server'
import { CONTRACT, SilencesBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { silences } from '@/modules/appApi/sound'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/silences']

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.GET, await silences(user.id, clipId))
  } catch (e) { return fail(e) }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.POST, await silences(user.id, clipId, await body(req, SilencesBody)))
  } catch (e) { return fail(e) }
}
