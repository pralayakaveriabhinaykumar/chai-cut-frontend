import { NextRequest } from 'next/server'
import { addedPath, here, removeFile, resultPath, saveFile, sendFile } from '@/server/dev/readyTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
type P = { params: Promise<{ job: string }> }

/** The finished video (?download=1: to keep), or with ?slot= one of the files that were added */
export const GET = (req: NextRequest, { params }: P) => here(async user => {
  const q = req.nextUrl.searchParams, slot = q.get('slot'), { job } = await params
  return sendFile(slot ? await addedPath(user, job, slot) : await resultPath(user, job), req.headers.get('range'),
    { 'Cache-Control': 'no-store', ...(q.has('download') ? { 'Content-Disposition': 'attachment; filename="shortcut-ready-template.mp4"' } : {}) })
})

/** ?slot=video|picture-1|clip-1|logo-1&name=x.mp4, the file itself as the body */
export const PUT = (req: NextRequest, { params }: P) => here(async user => {
  const q = req.nextUrl.searchParams
  await saveFile(user, (await params).job, q.get('slot') ?? '', q.get('name') ?? '', req.body)
  return Response.json({ ok: true })
})

export const DELETE = (req: NextRequest, { params }: P) => here(async user => {
  await removeFile(user, (await params).job, req.nextUrl.searchParams.get('slot') ?? '')
  return Response.json({ ok: true })
})
