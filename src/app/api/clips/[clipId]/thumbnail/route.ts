import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { addThumbnailPhoto, saveThumbnail } from '@/server/services/thumbnails'
import { bytesUnder } from '@/server/formUnder'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A photo to put on the cover: the picture itself is the body
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    const photo = await bytesUnder(req, 4 * 1024 * 1024, 'This photo is too big.', 413)
    if (!photo) return NextResponse.json({ error: 'The photo did not arrive. Try again.' }, { status: 400 })
    return NextResponse.json(await addThumbnailPhoto(user.id, clipId, req.headers.get('content-type') ?? '', photo.buffer))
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
