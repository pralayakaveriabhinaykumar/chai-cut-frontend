import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { startRemake, remakeStatus } from '@/server/services/aiBrollActions'
import { apiError } from '@/lib/api-error'
import { aiBrollAllowed } from '@/lib/aiBrollAccess'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * AI B-rolls ▸ Make again (Agentic B-roll stage 4): a new AI picture for one shot, made by the worker.
 * POST { part_id, shot: { said, idea, feeling, subject, shot_kind, prompt, indian, length_ms, motion }, note } → { id }
 * GET ?id= → { status: queued | running | done | failed, video_id, prompt, message }
 */
export async function POST(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  const body = await req.json().catch(() => null) as { part_id?: unknown; shot?: unknown; note?: unknown; mode?: unknown } | null
  try {
    const shot = body?.shot && typeof body.shot === 'object' ? body.shot as Record<string, unknown> : {}
    // mode 'chat': the note is the creator's message, read by the worker (lib/aiBrollChat.ts) — only for those AI B-roll
    // is on for (AI_BROLL_USERS: on QA developer@ only), as its pictures cost
    if (body?.mode === 'chat' && !aiBrollAllowed(process.env, user)) return NextResponse.json({ error: 'Changing a shot by typing is not on for this account yet' }, { status: 404 })
    return NextResponse.json(await startRemake(user.id, clipId, String(body?.part_id ?? ''), shot, typeof body?.note === 'string' ? body.note : '', body?.mode === 'chat' ? 'chat' : 'remake'))
  } catch (err) {
    return apiError(err)
  }
}

export async function GET(req: Request) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return NextResponse.json(await remakeStatus(user.id, new URL(req.url).searchParams.get('id') ?? ''))
  } catch (err) {
    return apiError(err)
  }
}
