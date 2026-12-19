import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { downloadLink } from '@/modules/appApi/clips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A 5-minute link to the exported file and its name, for Save to Photos and Share */
export async function GET(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    return ok(CONTRACT['clips/[clipId]/download'].GET, await downloadLink(user.id, clipId))
  } catch (e) { return fail(e) }
}
