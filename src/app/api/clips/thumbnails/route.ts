import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getThumbnails, makeThumbnails } from '@/server/services/thumbnails'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// How the clips' thumbnails are going, or the finished ones: ?ids=a,b,c
export async function GET(req: NextRequest) {
  const user = await requireUser()
  try {
    return NextResponse.json({ clips: await getThumbnails(user.id, (req.nextUrl.searchParams.get('ids') ?? '').split(',')) })
  } catch (err) {
    return apiError(err)
  }
}

// The Thumbnail button: { clip_ids, again?, text? (the user's own words, for a clip with no captions), lang? (english | native | hybrid) }
export async function POST(req: NextRequest) {
  const user = await requireUser()
  try {
    const body = await req.json().catch(() => ({})) as { clip_ids?: unknown; again?: unknown; text?: unknown; lang?: unknown }
    return NextResponse.json({ clips: await makeThumbnails(user.id, body.clip_ids, body.again === true, body.text, body.lang) })
  } catch (err) {
    return apiError(err)
  }
}
