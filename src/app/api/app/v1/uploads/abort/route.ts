import type { NextRequest } from 'next/server'
import { AbortBody, CONTRACT } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { abortUpload } from '@/modules/appApi/uploads'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Cancel an upload: what was sent so far is removed */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, AbortBody)
    await abortUpload(user.id, b.key, b.uploadId)
    return ok(CONTRACT['uploads/abort'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
