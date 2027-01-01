import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { exportClip } from '@/modules/appApi/clips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Export the clip in 1080p, charged as on the website (credits come back if it fails) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    return ok(CONTRACT['clips/[clipId]/export'].POST, { clip: await exportClip(user.id, clipId, fn => once(req, user.id, `export:${clipId}`, fn)) })
  } catch (e) { return fail(e) }
}
