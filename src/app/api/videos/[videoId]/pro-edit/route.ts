import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getProEdit, startProEdit } from '@/server/services/proEdit'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Pro edit (only where PRO_EDIT=on): start one with an optional prompt — { prompt }
export async function POST(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { videoId } = await params
  const body = await req.json().catch(() => null)
  try {
    // { prompt, takes: [more video ids, in order] } — several takes are edited into one with this video
    const takes = Array.isArray(body?.takes) ? body.takes.filter((t: unknown) => typeof t === 'string') : []
    return NextResponse.json(await startProEdit(user.id, videoId, typeof body?.prompt === 'string' ? body.prompt : undefined, takes))
  } catch (err: unknown) {
    return apiError(err)
  }
}

// The video's latest Pro edit: progress, and when done the finished video
export async function GET(_req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { videoId } = await params
  try {
    return NextResponse.json(await getProEdit(user.id, videoId))
  } catch (err: unknown) {
    return apiError(err)
  }
}
