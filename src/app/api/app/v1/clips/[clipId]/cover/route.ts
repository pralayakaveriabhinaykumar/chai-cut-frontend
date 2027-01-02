import type { NextRequest } from 'next/server'
import { CONTRACT, CoverBody, SaveCoverBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { cover, coverDo, saveCover } from '@/modules/appApi/covers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/cover']

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.GET, await cover(user.id, clipId))
  } catch (e) { return fail(e) }
}

/** Make (again), another language, or a cover saved to the phone. Pressed twice: the service has one run at a time for a clip */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.POST, await coverDo(user.id, clipId, await body(req, CoverBody)))
  } catch (e) { return fail(e) }
}

/** What was chosen and changed on the covers */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.PATCH, await saveCover(user.id, clipId, await body(req, SaveCoverBody)))
  } catch (e) { return fail(e) }
}
