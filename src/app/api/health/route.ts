import { health } from '@/server/health'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** For the uptime check: 200 while people can work, 503 when they can't. Says only what is up, never why not */
export async function GET() {
  const h = await health()
  return Response.json(h, { status: h.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
