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
    // (`focus_x`: where its subject is, 0-1 — the suggestion's; the cut goes there)
    const fx = typeof body.focus_x === 'number' && Number.isFinite(body.focus_x) ? Math.max(0, Math.min(1, body.focus_x)) : null
    return NextResponse.json(await importReelPhoto(user.id, body.ref, fx))
  } catch (err) {
    return apiError(err)
  }
}
