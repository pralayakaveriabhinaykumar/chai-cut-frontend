import type { NextRequest } from 'next/server'
import { CONTRACT, StartBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { startUpload } from '@/modules/appApi/uploads'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Starts an upload in parts (after the website's checks: size, storage, plan, credits) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, StartBody)
    return ok(CONTRACT['uploads/start'].POST, await startUpload(user.id, b))
  } catch (e) { return fail(e) }
}
