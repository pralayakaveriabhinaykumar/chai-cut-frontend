import type { NextRequest } from 'next/server'
import { CONTRACT, BrollRemakeBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { remade, remake } from '@/modules/appApi/brolls'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/brolls/remake']

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.GET, await remade(user.id, clipId, req.nextUrl.searchParams.get('id') ?? ''))
  } catch (e) { return fail(e) }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.POST, await remake(user.id, clipId, await body(req, BrollRemakeBody)))
  } catch (e) { return fail(e) }
}
