import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { addThumbnailPhoto, pickPeople, saveThumbnail } from '@/server/services/thumbnails'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A photo to put on the cover: the picture itself is the body. Or ?people=p0,p2: put them on the cover (cut out by the worker)
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    const people = req.nextUrl.searchParams.get('people')
    if (people !== null) return NextResponse.json(await pickPeople(user.id, clipId, people.split(',')))
    return NextResponse.json(await addThumbnailPhoto(user.id, clipId, req.headers.get('content-type') ?? '', await req.arrayBuffer()))
  } catch (err) {
    return apiError(err)
  }
}

// Keeps the cover's style, photo, words, sticker and the user's own changes
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    return NextResponse.json(await saveThumbnail(user.id, clipId, await req.json().catch(() => ({}))))
  } catch (err) {
    return apiError(err)
  }
}
