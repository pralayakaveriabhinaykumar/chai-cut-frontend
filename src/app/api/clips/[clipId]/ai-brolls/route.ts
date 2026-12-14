import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { suggestBrolls } from '@/server/services/aiBrolls'
import { brollLevel } from '@/server/services/brollPick'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// (two Gemini calls and the stock searches: about 15–30 s)
export const maxDuration = 120

/**
 * The editor's AI B-rolls ▸ Get B-rolls: Make my clips' B-roll picking on this clip, as suggestions.
 * Body: { words: [{ word, start_ms, end_ms }] (where heard on the timeline, from the clip's start),
 * start_ms, end_ms, level (1–5: the slider, how much B-roll) } — the editor's own words, so the times are the timeline's.
 */
export async function POST(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  const body = await req.json().catch(() => null) as { words?: unknown; start_ms?: unknown; end_ms?: unknown; level?: unknown } | null
  const start = Number(body?.start_ms), end = Number(body?.end_ms)
  if (!Array.isArray(body?.words) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return NextResponse.json({ error: 'words, start_ms and end_ms required' }, { status: 400 })
  }
  // (a clip is at most a few minutes: a few thousand words)
  const words = (body.words as unknown[]).slice(0, 6000).flatMap(w => {
    const x = w as { word?: unknown; start_ms?: unknown; end_ms?: unknown }
    const a = Number(x?.start_ms), b = Number(x?.end_ms)
    return typeof x?.word === 'string' && Number.isFinite(a) && Number.isFinite(b) ? [{ word: x.word.slice(0, 60), start_ms: a, end_ms: b }] : []
  })
  try {
    return NextResponse.json({ suggestions: await suggestBrolls(user.id, clipId, words, start, end, brollLevel(body.level)) })
  } catch (err) {
    return apiError(err)
  }
}
