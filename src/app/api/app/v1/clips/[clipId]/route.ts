import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { clip } from '@/modules/appApi/data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** One clip of the account (another account's: 404) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    return ok(CONTRACT['clips/[clipId]'].GET, { clip: await clip(user.id, clipId) })
  } catch (e) { return fail(e) }
}
