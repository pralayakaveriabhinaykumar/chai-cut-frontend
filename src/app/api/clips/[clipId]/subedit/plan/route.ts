import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { askPlan } from '@/server/services/subeditAsk'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The editor's Sub-edit panel: the clip planned on our server from its reading, with the person's choices (the
// planner never runs in the browser: owner's rule, 27 Dec 2026).
//   { range: [startMs, endMs], options: [choices, …] }            → { plans: [{ parts, report, shots }, …] }
//   { range, options: [choices], tap: { person, atMs } }          → { cutaway } (a click on someone, as a cutaway)
// range: the clip's stretch of the video now (the editor's, when its ends were dragged).
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    return NextResponse.json(await askPlan(user.id, clipId, await req.json().catch(() => null)), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return apiError(err)
  }
}
