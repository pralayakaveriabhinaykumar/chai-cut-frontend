import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { coverDownloaded } from '@/server/services/thumbnails'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A cover was downloaded, { style }: into the covers' log (thumbnail maker phase 5)
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    const body = await req.json().catch(() => ({})) as { style?: unknown }
    return NextResponse.json(await coverDownloaded(user.id, clipId, body.style))
  } catch (err) {
    return apiError(err)
  }
}
