import { NextRequest } from 'next/server'
import { here, previewPath, sendFile } from '@/server/dev/readyTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = (req: NextRequest, { params }: { params: Promise<{ id: string; name: string }> }) => here(async () => {
  const { id, name } = await params, path = previewPath(id, name)
  return path ? sendFile(path, req.headers.get('range'), { 'Cache-Control': 'private, max-age=60' }) : Response.json({ error: 'Not found' }, { status: 404 })
})
