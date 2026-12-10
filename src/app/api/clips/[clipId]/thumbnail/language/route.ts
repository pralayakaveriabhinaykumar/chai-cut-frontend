import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { setThumbnailLang } from '@/server/services/thumbnails'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The cover's language changed after it was made, { lang: "english" | "native" | "hybrid" }: new titles in it (user, 2026-12-10)
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    const body = await req.json().catch(() => ({})) as { lang?: unknown }
    return NextResponse.json(await setThumbnailLang(user.id, clipId, body.lang))
  } catch (err) {
    return apiError(err)
  }
}
