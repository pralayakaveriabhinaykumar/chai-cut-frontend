import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { soundPlayUrl } from '@/server/services/soundLibrary'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Listening to a library sound: on to its file (a stored file's link works for 6 hours, so it may be kept for one)
export async function GET(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const url = await soundPlayUrl(req.nextUrl.searchParams.get('id') ?? '')
    return new NextResponse(null, { status: 302, headers: { Location: url, 'Cache-Control': 'private, max-age=3600' } })
  } catch (err) {
    return apiError(err)
  }
}
