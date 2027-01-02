import type { NextRequest } from 'next/server'
import { CONTRACT, BrollStockBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { stock } from '@/modules/appApi/brolls'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/brolls/stock']

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.POST, await stock(user.id, clipId, await body(req, BrollStockBody)))
  } catch (e) { return fail(e) }
}
