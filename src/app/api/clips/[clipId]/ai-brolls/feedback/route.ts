import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { logFeedback } from '@/server/services/aiBrollActions'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * AI B-rolls: one swap, Make again, removal, own upload or stock search, with its reason (Agentic B-roll stage 4)
 * Body: { action, reason?, note?, shot: { said, idea, source, shot_kind, prompt, from, to, start_ms } }
 */
export async function POST(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    await logFeedback(user.id, clipId, (await req.json().catch(() => null)) ?? {})
    return NextResponse.json({ ok: true })
  } catch (err) {
    return apiError(err)
  }
}
