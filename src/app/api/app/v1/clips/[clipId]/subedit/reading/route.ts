import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { phoneReading } from '@/modules/appApi/subedit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }

/** A reading made on the phone: only the reading comes here, and it is checked before anything uses it */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT['clips/[clipId]/subedit/reading'].POST, await phoneReading(user.id, (await params).clipId, req) as never)
  } catch (e) { return fail(e) }
}
