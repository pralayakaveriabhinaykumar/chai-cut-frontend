import type { NextRequest } from 'next/server'
import { CONTRACT, BrollFileBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { brollFile } from '@/modules/appApi/brolls'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/brolls/file']

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.POST, { item: await brollFile(user.id, clipId, await body(req, BrollFileBody)) })
  } catch (e) { return fail(e) }
}
