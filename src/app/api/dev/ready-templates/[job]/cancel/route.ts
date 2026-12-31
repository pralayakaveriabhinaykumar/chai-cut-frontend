import { NextRequest } from 'next/server'
import { cancelJob, here, statusOf } from '@/server/dev/readyTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Stops the making; the files and words are kept → how it is now */
export const POST = (_req: NextRequest, { params }: { params: Promise<{ job: string }> }) => here(async user => {
  const { job } = await params
  await cancelJob(user, job)
  return Response.json(await statusOf(user, job))
})
