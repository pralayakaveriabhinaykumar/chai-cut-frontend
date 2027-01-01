import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { subEditCast } from '@/server/services/subjects'
import { cleanOptions, cutawayAt, mayPlan, planClip } from '@/server/services/subeditPlan'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The most choices planned in one request (the panel asks ahead for a few likely ones) */
const MAX_PLANS = 6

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
    const body = await req.json().catch(() => null) as { range?: unknown; options?: unknown; tap?: unknown } | null
    const list = Array.isArray(body?.options) ? body.options : null
    if (!list || !list.length || list.length > MAX_PLANS) return NextResponse.json({ error: 'Choose what to plan.' }, { status: 400 })
    const options = list.map(cleanOptions)
    if (options.some(o => !o)) return NextResponse.json({ error: 'Those Sub-edit choices aren’t valid.' }, { status: 400 })
    const range = body?.range
    if (!Array.isArray(range) || range.length !== 2 || !range.every(v => typeof v === 'number' && Number.isFinite(v)) || range[1] <= range[0]) {
      return NextResponse.json({ error: 'The clip’s stretch is missing.' }, { status: 400 })
    }
    if (!await mayPlan(user.id, options.length)) return NextResponse.json({ error: 'Too many changes at once. Wait a moment and try again.' }, { status: 429 })

    const { cast } = await subEditCast(user.id, clipId)
    if (!cast) return NextResponse.json({ error: 'This clip has no Sub-edit reading. Sub-edit it first.' }, { status: 409 })
    // (the plan must line up with the reading: the editor says so before asking, this keeps it so)
    if (range[0] < cast.startMs - 100 || range[1] > cast.endMs + 100) {
      return NextResponse.json({ error: 'The clip’s start or end moved since it was read. Read the clip again to plan the new part too.' }, { status: 409 })
    }

    if (body?.tap !== undefined) {
      const tap = body.tap as { person?: unknown; atMs?: unknown } | null
      const person = tap?.person, atMs = tap?.atMs
      if (typeof person !== 'number' || !Number.isInteger(person) || typeof atMs !== 'number' || !Number.isFinite(atMs)) {
        return NextResponse.json({ error: 'Click someone to cut to.' }, { status: 400 })
      }
      return NextResponse.json({ cutaway: cutawayAt(cast, options[0]!, atMs, person) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const plans = options.map(o => planClip(cast, o!, [range[0], range[1]]))
    return NextResponse.json({ plans }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return apiError(err)
  }
}
