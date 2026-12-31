import { NextRequest } from 'next/server'
import { here, saveCaptions, startWords, wordsOf } from '@/server/dev/readyTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
type P = { params: Promise<{ job: string }> }

/** How far the reading is, and the captions when they are there */
export const GET = (_req: NextRequest, { params }: P) => here(async user => Response.json(await wordsOf(user, (await params).job)))

/** { start_s } → listens to that part of the video */
export const POST = (req: NextRequest, { params }: P) => here(async user => {
  const b = await req.json().catch(() => ({})), { job } = await params
  await startWords(user, job, Number(b.start_s))
  return Response.json(await wordsOf(user, job))
})

/** { captions } → the person's corrections */
export const PUT = (req: NextRequest, { params }: P) => here(async user => {
  const b = await req.json().catch(() => ({}))
  await saveCaptions(user, (await params).job, b.captions)
  return Response.json({ ok: true })
})
