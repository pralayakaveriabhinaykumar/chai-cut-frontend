import { CONTRACT } from '@/modules/appApi/contract'
import { ok } from '@/modules/appApi/respond'

export const dynamic = 'force-dynamic'

/** The phone app's first call: is the API there, and is this app version still supported (plan stage 10) */
export async function GET() {
  return ok(CONTRACT.health.GET, {
    ok: true,
    api: 'app-v1',
    minAppVersion: process.env.APP_MIN_VERSION ?? '1.0.0',
    time: new Date().toISOString(),
  })
}
