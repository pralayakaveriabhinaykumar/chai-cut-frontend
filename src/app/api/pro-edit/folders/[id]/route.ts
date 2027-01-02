import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { folderVideo, renameFolder } from '@/server/services/proEditFolders'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A Pro edit's folder on the dashboard: its newest finished video
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return NextResponse.json(await folderVideo(user.id, (await params).id))
  } catch (err: unknown) {
    return apiError(err)
  }
}

// Rename it: { name }
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await renameFolder(user.id, (await params).id, body?.name))
  } catch (err: unknown) {
    return apiError(err)
  }
}
