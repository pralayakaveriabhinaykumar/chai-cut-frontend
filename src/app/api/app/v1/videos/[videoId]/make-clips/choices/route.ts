import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { makeChoices } from '@/modules/appApi/makeChoices'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** What Make my clips can be asked for: caption and title looks, brand kits, B-rolls, and the low-quality question */
export async function GET(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    return ok(CONTRACT['videos/[videoId]/make-clips/choices'].GET, await makeChoices(user.id, videoId))
  } catch (e) { return fail(e) }
}
