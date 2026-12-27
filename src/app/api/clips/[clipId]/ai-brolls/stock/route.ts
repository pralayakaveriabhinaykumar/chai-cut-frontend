import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { stockForShot } from '@/server/services/aiBrollActions'
import { cleanAlt } from '@/lib/aiBrolls'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * AI B-rolls ▸ Find stock (Agentic B-roll stage 4): our free libraries searched for one shot's moment, for Swap.
 * Body: { queries: string[], subject?, indian?, photo? } → { alts } (the same shape the clip's note keeps)
 */
export async function POST(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  try {
    const found = await stockForShot(user.id, clipId, body ?? {})
    return NextResponse.json({ alts: found.flatMap(c => cleanAlt(c) ?? []) })
  } catch (err) {
    return apiError(err)
  }
}
