import { NextRequest } from 'next/server'
import { here, listReadyTemplates, listVideos, newJob } from '@/server/dev/readyTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The ready templates (?check=1: only whether they are here, for the dashboard's button; ?videos=1: this person's own videos) */
export const GET = (req: NextRequest) => here(async user => {
  const q = req.nextUrl.searchParams
  return Response.json(q.has('check') ? { on: true } : q.has('videos') ? { videos: await listVideos(user) } : { templates: await listReadyTemplates() })
})

/** { template } → { job }: a new video to be made with it */
export const POST = (req: NextRequest) => here(async user => {
  const b = await req.json().catch(() => ({}))
  return Response.json({ job: await newJob(user, String(b.template ?? '')) })
})
