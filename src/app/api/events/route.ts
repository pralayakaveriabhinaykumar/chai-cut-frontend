import { auth } from '@/auth'
import { makeEventsHandler } from '@/server/services/liveStream'
import { getLiveHub } from '@/server/services/liveHubServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Live progress of the signed-in person's jobs (spec 015 T071); LIVE_UPDATES=on to use, else 204 */
export const GET = makeEventsHandler({
  enabled: () => process.env.LIVE_UPDATES === 'on',
  userId: async () => {
    const session = await auth()
    return session?.replaced ? null : (session?.user?.id ?? null)
  },
  hub: getLiveHub,
})
