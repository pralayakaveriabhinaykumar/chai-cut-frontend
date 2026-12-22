import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { paintPeople, personFrames, pickPeople } from '@/server/services/thumbnails'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A person's frames as the tools saw them, ?who=p0 (People tab, for testing on QA)
export async function GET(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    return NextResponse.json(await personFrames(user.id, clipId, req.nextUrl.searchParams.get('who')))
  } catch (err) {
    return apiError(err)
  }
}

// The people to put on the cover, { people: ["p0", "p2"] }: one, or any of them combined (cut out by the worker);
// `paint`: more covers painted with them.
// Its own address, not the photo upload's: a pick taken for an upload answered "Add a JPG, PNG or WebP photo."
// (2026-12-09)
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    const body = await req.json().catch(() => ({})) as { people?: unknown; paint?: unknown }
    return NextResponse.json(await (body.paint === true ? paintPeople : pickPeople)(user.id, clipId, body.people))
  } catch (err) {
    // (why a pick was refused, in the server log too)
    const e = err as { status?: number; message?: string }
    if (e.status && e.status < 500) console.warn(`[thumbnail] people for clip ${clipId} refused: ${e.message}`)
    return apiError(err)
  }
}
