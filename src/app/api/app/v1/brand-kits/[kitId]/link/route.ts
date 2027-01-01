import type { NextRequest } from 'next/server'
import { CONTRACT, KitLinkBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { fillKit } from '@/modules/appApi/brandKits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The kit filled from a website or profile link */
export async function POST(req: NextRequest, { params }: { params: Promise<{ kitId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, KitLinkBody)
    return ok(CONTRACT['brand-kits/[kitId]/link'].POST, await fillKit(user.id, (await params).kitId, b.url))
  } catch (e) { return fail(e) }
}
