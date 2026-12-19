import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { cancelExport } from '@/modules/appApi/clips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Stop an export: the clip goes back to its last export, or a draft */
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    return ok(CONTRACT['clips/[clipId]/export/cancel'].POST, { clip: await cancelExport(user.id, clipId) })
  } catch (e) { return fail(e) }
}
