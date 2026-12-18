import type { NextRequest } from 'next/server'
import { CONTRACT, PartsBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { signParts } from '@/modules/appApi/uploads'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Addresses to send parts of the file to (straight to storage), up to 100 at a time */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, PartsBody)
    return ok(CONTRACT['uploads/parts'].POST, { urls: await signParts(user.id, b.key, b.uploadId, b.partNumbers) })
  } catch (e) { return fail(e) }
}
