import { NextRequest } from 'next/server'
import { deleteJob, draftOf, here, startJob, statusOf } from '@/server/dev/readyTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
type P = { params: Promise<{ job: string }> }

/** How far it is (?draft=1: what has been added so far) */
export const GET = (req: NextRequest, { params }: P) => here(async user => {
  const { job } = await params
  return Response.json(req.nextUrl.searchParams.has('draft') ? await draftOf(user, job) : await statusOf(user, job))
})

/** { start_s } → makes it */
export const POST = (req: NextRequest, { params }: P) => here(async user => {
  const b = await req.json().catch(() => ({})), { job } = await params
  await startJob(user, job, Number(b.start_s))
  return Response.json(await statusOf(user, job))
})

export const DELETE = (_req: NextRequest, { params }: P) => here(async user => {
  await deleteJob(user, (await params).job)
  return Response.json({ ok: true })
})
