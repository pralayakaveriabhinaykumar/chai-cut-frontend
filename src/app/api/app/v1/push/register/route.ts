import type { NextRequest } from 'next/server'
import { CONTRACT, PushBody } from '@/modules/appApi/contract'
import { body, error, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { looksLikeExpoToken, registerToken } from '@/modules/appApi/push'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** This phone's push token, for "your video is read", "clips are ready", "your reel is ready" */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, PushBody)
    if (!looksLikeExpoToken(b.token)) return error(400, 'Not a push token', 'bad_request')
    await registerToken(user.id, user.sid, b.token, b.platform ?? null)
    return ok(CONTRACT['push/register'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
