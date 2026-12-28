import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import manifest from '@/modules/subeditReader/manifest.json'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One of the device reader's model files, from storage (subedit-reader/models/<name>). Only files in the manifest;
// the browser checks each against its pin and keeps it, so this is fetched once per device.
const NAMES = new Set((manifest as Array<{ name: string }>).map(f => f.name))

export async function GET(_req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { name } = await params
  if (!NAMES.has(name)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { GetObjectCommand } = await import('@aws-sdk/client-s3')
  const { r2, R2_BUCKET } = await import('@/lib/r2')
  try {
    const got = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: `subedit-reader/models/${name}` }))
    const body = got.Body?.transformToWebStream()
    if (!body) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return new NextResponse(body as ReadableStream, {
      headers: {
        'Content-Type': name.endsWith('.json') ? 'application/json' : 'application/octet-stream',
        ...(got.ContentLength ? { 'Content-Length': String(got.ContentLength) } : {}),
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    })
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
}
