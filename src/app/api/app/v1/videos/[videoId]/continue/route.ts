import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { checkId } from '@/modules/appApi/data'
import { continueLinkImport } from '@/server/services/ingest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A link import waiting for the OK on its credits (status awaiting_ok): OK, read it */
export async function POST(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    await once(req, user.id, `continue:${videoId}`, () => continueLinkImport(user.id, checkId(videoId)))
    return ok(CONTRACT['videos/[videoId]/continue'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
