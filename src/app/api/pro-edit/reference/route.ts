import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { referenceUpload } from '@/server/services/proEditChat'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A style reference reel for a new edit: { name, type, size } → where to put it ({ key, url }, a signed upload). What is wanted of its song goes with the edit: reference.song in api/pro-edit
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await referenceUpload(user.id, String(body?.name ?? ''), String(body?.type ?? ''), Number(body?.size ?? 0)))
  } catch (err) {
    return apiError(err)
  }
}
