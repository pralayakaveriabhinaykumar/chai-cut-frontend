import type { NextRequest } from 'next/server'
import { CONTRACT, SoundBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { sounds, takeSound } from '@/modules/appApi/media'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const C = CONTRACT['media/sounds']

/** The sound library: music and short effects */
export async function GET(req: NextRequest) {
  try {
    await requireAppUser(req)
    return ok(C.GET, await sounds(process.env.APP_URL || process.env.NEXTAUTH_URL || req.nextUrl.origin))
  } catch (e) { return fail(e) }
}

/** One of them becomes the person's own file, for their clips (again: the same file) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(C.POST, { item: await takeSound(user.id, (await body(req, SoundBody)).id) })
  } catch (e) { return fail(e) }
}
