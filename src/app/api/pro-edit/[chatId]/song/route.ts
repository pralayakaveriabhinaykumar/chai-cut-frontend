import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { planSongFit, setPlanSong } from '@/server/services/proEditSong'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The song of the plan on the screen (SONG_PICKS=on): POST { song: { key, name }, round } puts theirs in, DELETE { round } takes it out. GET: how it fits
const does = (takeOut: boolean) => async (req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) => {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await setPlanSong(user.id, chatId, takeOut ? null : body?.song ?? {}, body?.round))
  } catch (err: unknown) {
    return apiError(err)
  }
}
export const POST = does(false)
export const DELETE = does(true)
export async function GET(_req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return NextResponse.json(await planSongFit(user.id, (await params).chatId))
  } catch (err: unknown) {
    return apiError(err)
  }
}
