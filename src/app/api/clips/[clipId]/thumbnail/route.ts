import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { saveThumbnail } from '@/server/services/thumbnails'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Keeps the cover's style, photo, words and sticker as chosen
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    return NextResponse.json(await saveThumbnail(user.id, clipId, await req.json().catch(() => ({}))))
  } catch (err) {
    return apiError(err)
  }
}
