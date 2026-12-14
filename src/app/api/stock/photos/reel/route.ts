import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { importReelPhoto } from '@/server/services/aiBrolls'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A Wikimedia Commons photo saved to the user's photos cropped to fill the reel (a full-screen B-roll)
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  if (typeof body?.ref !== 'string') return NextResponse.json({ error: 'ref required' }, { status: 400 })
  try {
    return NextResponse.json(await importReelPhoto(user.id, body.ref))
  } catch (err) {
    return apiError(err)
  }
}
