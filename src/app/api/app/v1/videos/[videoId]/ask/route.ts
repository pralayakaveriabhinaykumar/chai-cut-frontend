import type { NextRequest } from 'next/server'
import { AskBody, CONTRACT } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { ask, askPrice } from '@/modules/appApi/ask'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** What a search of this video costs */
export async function GET(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT['videos/[videoId]/ask'].GET, await askPrice(user.id, (await params).videoId))
  } catch (e) { return fail(e) }
}

/** Ask AI: the moments that fit the words. Its price first (402 `ask_costs` with the credits), then again with `pay` */
export async function POST(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    const b = await body(req, AskBody)
    return ok(CONTRACT['videos/[videoId]/ask'].POST, { moments: await once(req, user.id, `ask:${videoId}`, () => ask(user.id, videoId, b.query, b.pay === true)) })
  } catch (e) { return fail(e) }
}
