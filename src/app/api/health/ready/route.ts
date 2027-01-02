import { health } from '@/server/health'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** For a release: may this new copy take people? Only the database counts: a stuck job queue must not keep a website fix out */
export async function GET() {
  const { database } = await health()
  return Response.json({ ok: database }, { status: database ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
