import type { NextRequest } from 'next/server'
import { CONTRACT, PriceBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { priceFor } from '@/modules/appApi/uploads'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Before uploading: can this video be uploaded, and what does reading it cost (in plain words, nothing sold) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, PriceBody)
    return ok(CONTRACT['uploads/price'].POST, await priceFor(user.id, b))
  } catch (e) { return fail(e) }
}
