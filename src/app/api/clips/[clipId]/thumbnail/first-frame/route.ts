import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getFirstFrame, setFirstFrame } from '@/server/services/thumbnails'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The cover the video starts with (spec 014 stage F): GET whether there is one; POST the finished cover (a JPG body);
// DELETE: the video starts as it is
export async function GET(_req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try { return NextResponse.json(await getFirstFrame(user.id, clipId)) } catch (err) { return apiError(err) }
}
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try { return NextResponse.json(await setFirstFrame(user.id, clipId, req.headers.get('content-type') ?? '', await req.arrayBuffer())) } catch (err) { return apiError(err) }
}
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try { return NextResponse.json(await setFirstFrame(user.id, clipId, '', null)) } catch (err) { return apiError(err) }
}
