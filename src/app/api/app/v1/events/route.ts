import type { NextRequest } from 'next/server'
import { fail } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { makeEventsHandler } from '@/server/services/liveStream'
import { getLiveHub } from '@/server/services/liveHubServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The website's live stream (api/events) for a phone: each change of its person's jobs as it happens. LIVE_UPDATES=on to use, else 204 and the app keeps asking */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const res = await makeEventsHandler({ enabled: () => process.env.LIVE_UPDATES === 'on', userId: async () => user.id, hub: getLiveHub })(req)
    return res.status === 200 ? res : new Response(null, { status: res.status, headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) { return fail(e) }
}
