import { NextRequest, NextResponse } from 'next/server'
import { DEFAULT_OPTIONS } from '@/server/subedit/types'
import { asCast, cleanOptions, planKeyOk, planParts, readWorkerBody } from '@/server/services/subeditPlan'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The worker's planner: the clip board's Sub-edit button and Make my clips read a clip on the worker and have it
// planned here, so Raj's planner lives in one place only (this server: owner's rule of 27 Dec 2026 and the note's
// "one copy", 28 Dec 2026). Only the worker may call it: its key (Authorization: Bearer SUBEDIT_PLAN_KEY, the same
// value on both services). No sign-in, no user: the worker has already checked whose clip it is.
//   { cast, options, range: [startMs, endMs] }  (gzipped: Content-Encoding: gzip)  → { parts, report }
export async function POST(req: NextRequest) {
  if (!process.env.SUBEDIT_PLAN_KEY) return NextResponse.json({ error: 'Sub-edit planning is not set up on this server (SUBEDIT_PLAN_KEY).' }, { status: 503 })
  if (!planKeyOk(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = readWorkerBody(Buffer.from(await req.arrayBuffer()), req.headers.get('content-encoding')) as { cast?: unknown; options?: unknown; range?: unknown } | null
  if (!body) return NextResponse.json({ error: 'The request is not a reading (JSON, at most 64 MB).' }, { status: 400 })
  const cast = asCast(body.cast)
  const options = cleanOptions(body.options ?? DEFAULT_OPTIONS)
  const range = body.range
  if (!cast || !options) return NextResponse.json({ error: 'The reading or the choices are not valid.' }, { status: 400 })
  if (!Array.isArray(range) || range.length !== 2 || !range.every(v => typeof v === 'number' && Number.isFinite(v)) || range[1] <= range[0]) {
    return NextResponse.json({ error: 'The clip’s stretch is missing.' }, { status: 400 })
  }
  try {
    const t0 = Date.now()
    const out = planParts(cast, options, [range[0], range[1]])
    return NextResponse.json({ ...out, ms: Date.now() - t0 }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('[subedit] worker plan failed:', e)
    return NextResponse.json({ error: 'The plan failed.' }, { status: 500 })
  }
}
