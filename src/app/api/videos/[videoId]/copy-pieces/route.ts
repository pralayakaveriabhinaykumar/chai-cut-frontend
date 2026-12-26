import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { copyPiecesGet, copyPiecesPost } from '@/server/services/copyPieces'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ videoId: string }> }

// Spec 015 (FR-18): the editing copy in pieces. COPY_MODE unset / full → GET { pieces: [], mode: 'full' }, POST 409
export async function GET(req: NextRequest, { params }: Ctx) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { videoId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(videoId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const a = await copyPiecesGet(user.id, videoId, req.nextUrl.searchParams)
    return NextResponse.json(a.body, { status: a.status })
  } catch (err) {
    return apiError(err)
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { videoId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(videoId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const body = await req.json().catch(() => null)
    const a = await copyPiecesPost(user.id, videoId, body)
    return NextResponse.json(a.body, { status: a.status })
  } catch (err) {
    return apiError(err)
  }
}
