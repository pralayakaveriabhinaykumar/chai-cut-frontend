import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import manifest from '@/modules/subeditReader/manifest.json'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// What the device reader needs to start (Job 2): the model files' pins (src/modules/subeditReader/manifest.json,
// made in the lab from the files the server reader runs) and where everything is served from.
export async function GET() {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json({
    manifest,
    base: '/api/subedit/reader/models',
    wasm: { ort: '/subedit-reader/ort/', vision: '/subedit-reader/vision', audio: '/subedit-reader/audio' },
    workerUrl: '/subedit-reader/reader.worker.js',
  }, { headers: { 'Cache-Control': 'private, max-age=300' } })
}
