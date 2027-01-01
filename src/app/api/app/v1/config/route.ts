import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { switches } from '@/server/switches'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** What is turned off now, and the oldest app version that still works. The app asks at start and every minute; no sign-in needed */
export async function GET(req: NextRequest) {
  try {
    const { off, versions } = await switches()
    const v = versions[new URL(req.url).searchParams.get('platform') ?? '']
    return ok(CONTRACT.config.GET, { off, minAppVersion: v?.min ?? process.env.APP_MIN_VERSION ?? '1.0.0', updateUrl: v?.url ?? null })
  } catch (e) { return fail(e) }
}
