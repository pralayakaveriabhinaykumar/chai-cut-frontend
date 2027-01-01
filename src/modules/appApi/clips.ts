import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { z } from 'zod'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { creditsMode, exportCredits } from '@/lib/credits'
import { finishedNote } from '@/lib/notices'
import {
  AI_EDIT_CANCELLED, cancelAutoClips, confirmAutoClips, createAutoClips, getAutoClips,
} from '@/server/services/videos'
import { MAX_CLIP_MS, MIN_CLIP_MS } from '@/lib/trims'
import { createClip } from '@/server/services/clips'
import { cancelRender, freeExports, queueRender, RENDER_CANCELLED } from '@/server/services/export'
import { activity } from '@/server/services/notices'
import { checkId, clip, video } from './data'
import { captionStyleOf, kitUsed, mayUseAiBrolls } from './makeChoices'
import type { ActivityItem, ClipDetail, MakeBody, MakeClipsState, MakeJob, MakeStarted } from './contract'

/**
 * The app's clip routes (plan stage 4): Make my clips, the clip board, exports and downloads. Everything goes through
 * the website's own services (Make my clips: services/videos.ts; exports: services/export.ts), so the charges, refunds,
 * limits and files are exactly the website's.
 */

const notFound = () => Object.assign(new Error('Not found'), { status: 404, code: 'not_found' })
const sign = (key: string, expiresIn: number, extra: Partial<ConstructorParameters<typeof GetObjectCommand>[0]> = {}) =>
  getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key, ...extra }), { expiresIn }).catch(() => null)

/** Signed links to play a clip stay good this long (as the website's clip board) */
const PLAY_SECONDS = 43200
/** A download link is short-lived: the app fetches the file at once */
const DOWNLOAD_SECONDS = 300

// ── Make my clips ────────────────────────────────────────────────────────────

/** The latest Make my clips run of a video and what a run costs (only where credits are on) */
export async function makeClipsState(userId: string, videoId: string): Promise<z.infer<typeof MakeClipsState>> {
  await video(userId, videoId)
  const { job } = await getAutoClips(userId, videoId)
  const on = creditsMode() === 'on'
  let price: z.infer<typeof MakeClipsState>['price'] = null
  if (on) {
    const { clipAllowance } = await import('@/server/services/aiUsage')
    const { balance } = await import('@/server/services/credits')
    const [a, b] = await Promise.all([clipAllowance(userId, videoId), balance(userId)])
    price = {
      clipCredits: a.clipCredits, perRun: a.perRun, dayLeft: a.dayLeft, videoLeft: a.videoLeft,
      savedLeft: a.savedLeft, nextSearchCredits: a.nextSearchCredits, balance: b.balance,
    }
  }
  return {
    job: job ? {
      id: job.id as string,
      status: job.status as z.infer<typeof MakeJob>['status'],
      progress: Number(job.progress) || 0,
      stage: job.stage ?? null,
      error: (job.error as string | null) ?? null,
      stopped: job.error === AI_EDIT_CANCELLED,
      clipCount: Number(job.clip_count) || 0,
      foundCount: Number(job.found_count) || 0,
    } : null,
    // (with credits off nothing is charged and a run can ask for up to 10)
    maxClips: price ? Math.min(10, price.perRun) : 10,
    price,
  }
}

/** With none chosen: the account's usual kit; with no kits, 'default' (none goes on) */
async function brandKitFor(userId: string): Promise<string> {
  try {
    const k = kitUsed((await (await import('@/server/services/brandKits')).listBrandKits(userId)).kits)
    return !k || k.data.is_default ? 'default' : k.id
  } catch { return 'default' }
}

/** Starts a run; what isn't chosen has the website's default look */
export async function startMakeClips(userId: string, videoId: string, b: z.infer<typeof MakeBody>): Promise<z.infer<typeof MakeStarted>> {
  checkId(videoId)
  const ai = b.brolls === 'ai' && await mayUseAiBrolls(userId)
  const r = await createAutoClips(userId, videoId, b.count, b.brolls === 'stock' || b.brolls === 'ai', {
    captions: b.captions !== false, title: b.title !== false, motion: true, layouts: true,
    captionLanguage: b.captionLanguage ?? 'native', titleLanguage: b.titleLanguage ?? 'roman',
    brandKit: b.brandKit ?? await brandKitFor(userId),
    aspect: '9:16', layoutList: ['fill', 'fit', 'split', 'three'], captionStyle: captionStyleOf(b.captionStyle), frame: null, titleStyle: b.titleStyle, titleFont: b.titleFont,
    brollAi: ai, brollAmount: b.brollAmount, splitsAnyway: b.splitsAnyway,
    search: b.search === 'new' ? 'new' : 'more', pay: b.pay === true,
  })
  return { jobId: r.ai_edit_job_id, clipCount: r.clip_count, limitedBy: r.limited_by ?? null, search: r.search, credits: r.credits }
}

export async function confirmMakeClips(userId: string, videoId: string) {
  await confirmAutoClips(userId, checkId(videoId))
}

export async function stopMakeClips(userId: string, videoId: string) {
  await cancelAutoClips(userId, checkId(videoId))
}

// ── By hand ──────────────────────────────────────────────────────────────────

/** A new clip of this stretch of the video. Nothing is charged and nothing is made yet: it can be watched, and exported */
export async function newClip(userId: string, videoId: string, b: { startMs: number; endMs: number; title?: string }) {
  const v = await video(userId, videoId)
  const bad = (message: string) => Object.assign(new Error(message), { status: 400, code: 'bad_request' })
  if (v.status !== 'ready') throw Object.assign(new Error('This video is still processing. Try again once it is ready.'), { status: 409, code: 'not_ready' })
  const length = b.endMs - b.startMs
  if (length <= 0) throw bad('The end must be after the start')
  if (length < MIN_CLIP_MS) throw bad('A clip must be at least 1 second')
  if (length > MAX_CLIP_MS) throw bad('A clip can be up to 5 minutes')
  if (v.durationMs && (b.startMs >= v.durationMs || b.endMs > v.durationMs + 1000)) throw bad('That is past the end of the video')
  const { clip_id } = await createClip(userId, { video_id: v.id, start_ms: b.startMs, end_ms: b.endMs, title: b.title || undefined })
  return clip_id as string
}

/** Deleting a video while it is being made into something keeps its credits and gives nothing for them: said instead */
export async function notBusy(userId: string, ids: string[]): Promise<void> {
  const [busy] = await sql`
    SELECT 1 FROM videos v WHERE v.id = ANY(${ids}) AND v.user_id = ${userId} AND (
      EXISTS (SELECT 1 FROM clips c WHERE c.video_id = v.id AND c.status = 'rendering')
      OR EXISTS (SELECT 1 FROM ai_edit_jobs j WHERE j.video_id = v.id AND j.status IN ('queued', 'running'))) LIMIT 1`
  if (busy) throw Object.assign(new Error('One of these videos is making clips or exporting. Wait for it, or stop it first.'), { status: 409, code: 'busy' })
}

export async function videoLink(userId: string, videoId: string): Promise<string> {
  await video(userId, videoId)
  const [row] = await sql`SELECT storage_path, to_jsonb(v)->>'proxy_path' AS proxy_path FROM videos v WHERE id = ${videoId} AND user_id = ${userId}`
  const key = (row?.proxy_path || row?.storage_path) as string | null
  const url = key ? await sign(key, PLAY_SECONDS) : null
  if (!url) throw Object.assign(new Error('This video can’t be played yet. Try again once it is ready.'), { status: 409, code: 'not_ready' })
  return url
}

// ── One clip ─────────────────────────────────────────────────────────────────

/** A clip with what its page needs: what to play, the export's price, where an export stands */
export async function clipDetail(userId: string, clipId: string): Promise<z.infer<typeof ClipDetail>> {
  const summary = await clip(userId, clipId)
  const [row] = await sql`
    SELECT c.output_storage_path, v.storage_path, to_jsonb(v)->>'proxy_path' AS proxy_path,
      (SELECT j.status FROM jobs j WHERE j.type = 'render' AND j.payload->>'clip_id' = c.id::text
         AND j.status IN ('queued', 'processing') ORDER BY j.created_at DESC LIMIT 1) AS export_job,
      (SELECT jsonb_build_object('status', j.status, 'error', j.error) FROM jobs j WHERE j.type = 'render'
         AND j.payload->>'clip_id' = c.id::text ORDER BY j.created_at DESC LIMIT 1) AS last_job
    FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${summary.id} AND v.user_id = ${userId}`
  if (!row) throw notFound()

  // What to play: the export as it will be shared; before one, the moment in the video itself (no captions yet)
  let play: z.infer<typeof ClipDetail>['play'] = null
  if (summary.exported && row.output_storage_path) {
    const url = await sign(row.output_storage_path as string, PLAY_SECONDS)
    if (url) play = { kind: 'export', url, fromMs: 0, toMs: null }
  }
  if (!play && (row.proxy_path || row.storage_path)) {
    const url = await sign((row.proxy_path || row.storage_path) as string, PLAY_SECONDS)
    if (url) play = { kind: 'source', url, fromMs: summary.startMs, toMs: summary.endMs }
  }

  let exportPrice: z.infer<typeof ClipDetail>['exportPrice'] = null
  if (creditsMode() !== 'off') {
    const { playLength } = await import('@/server/services/clipLength')
    const length = await playLength({ id: summary.id, start_ms: summary.startMs, end_ms: summary.endMs })
    const free = (await freeExports([summary.id])).has(summary.id)
    let credits = 0
    try { credits = free ? 0 : exportCredits(length) } catch { credits = 0 }
    exportPrice = { credits, free, tooLong: !free && credits === 0 }
  }

  const last = row.last_job as { status: string; error: string | null } | null
  const exportError = last?.status === 'failed' && last.error !== RENDER_CANCELLED && summary.status !== 'rendering'
    ? 'The last export didn’t finish. Try again.' : null
  return {
    ...summary, play, exportPrice,
    exportJob: summary.status === 'rendering' ? ((row.export_job as 'queued' | 'processing' | null) ?? 'queued') : null,
    exportError,
  }
}

const MAX_TITLE = 80

/** Rename (empty: back to "Clip N") and the heart, as the website's clip board */
export async function updateClip(userId: string, clipId: string, b: { title?: string | null; favorite?: boolean }) {
  checkId(clipId)
  if (b.title !== undefined) {
    const title = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim() : ''
    if (title.length > MAX_TITLE) throw Object.assign(new Error(`A clip's name can be at most ${MAX_TITLE} characters`), { status: 400, code: 'bad_request' })
    const rows = await sql`
      UPDATE clips c SET title = ${title || null} FROM videos v
      WHERE c.id = ${clipId} AND v.id = c.video_id AND v.user_id = ${userId} RETURNING c.id`
    if (!rows.length) throw notFound()
  }
  if (b.favorite !== undefined) {
    const [col] = await sql`SELECT 1 FROM information_schema.columns WHERE table_name = 'clips' AND column_name = 'favorite'`
    if (!col) throw Object.assign(new Error('Favourites will work after the next backend update'), { status: 503, expose: true, code: 'not_ready' })
    const rows = await sql`
      UPDATE clips c SET favorite = ${b.favorite} FROM videos v
      WHERE c.id = ${clipId} AND v.id = c.video_id AND v.user_id = ${userId} RETURNING c.id`
    if (!rows.length) throw notFound()
  }
  return clipDetail(userId, clipId)
}

/** Export in 1080p, charged as on the website (a Make my clips clip's first export is in its price) */
export async function exportClip(userId: string, clipId: string, oneTap: (fn: () => Promise<unknown>) => Promise<unknown> = fn => fn()) {
  await clip(userId, clipId)
  await oneTap(() => queueRender(userId, clipId, '1080p'))
  return clipDetail(userId, clipId)
}

/** Stop an export: the clip goes back to its last export, or a draft */
export async function cancelExport(userId: string, clipId: string) {
  await clip(userId, clipId)
  await cancelRender(userId, clipId)
  return clipDetail(userId, clipId)
}

/** A safe file name for the clip (its title in any language; plain letters only where needed) */
export function fileNameFor(title: string | null): string {
  const t = (title?.trim() || 'Shortcut clip').slice(0, 80).replace(/[\/\\:*?"<>|\u0000-\u001f]/g, '').trim()
  return `${t || 'Shortcut clip'}.mp4`
}

/** A short-lived link to the exported file, for Save to Photos and Share */
export async function downloadLink(userId: string, clipId: string): Promise<{ url: string; fileName: string; expiresAt: string }> {
  const c = await clip(userId, clipId)
  const [row] = await sql`
    SELECT c.output_storage_path FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${c.id} AND v.user_id = ${userId}`
  if (!c.exported || !row?.output_storage_path) throw Object.assign(new Error('This clip has no export yet'), { status: 409, code: 'not_exported' })
  const fileName = fileNameFor(c.title)
  const ascii = fileName.replace(/[^\x20-\x7E]/g, '').trim() || 'shortcut-clip.mp4'
  const url = await sign(row.output_storage_path as string, DOWNLOAD_SECONDS, {
    ResponseContentDisposition: `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    ResponseContentType: 'video/mp4',
  })
  if (!url) throw Object.assign(new Error('Could not prepare the download. Try again.'), { status: 503, expose: true, code: 'try_again' })
  return { url, fileName, expiresAt: new Date(Date.now() + DOWNLOAD_SECONDS * 1000).toISOString() }
}

// ── Finished work ────────────────────────────────────────────────────────────

/** How far back the app's list of finished work looks */
const RECENT_MS = 7 * 24 * 60 * 60_000

/** Work that finished lately (readings, Make my clips runs, exports), newest first, in the website's words */
export async function recentActivity(userId: string, limit = 30): Promise<{ running: number; items: z.infer<typeof ActivityItem>[] }> {
  const a = await activity(userId, new Date(Date.now() - RECENT_MS), { lookbackMs: RECENT_MS })
  const at = new Map<string, string>()
  const ids = a.finished.map(f => f.id)
  if (ids.length) {
    const rows = await sql<{ id: string; updated_at: Date }[]>`SELECT id, updated_at FROM jobs WHERE id = ANY(${ids})`
    for (const r of rows) at.set(r.id, new Date(r.updated_at).toISOString())
  }
  const items = a.finished.map(f => {
    const n = finishedNote(f)
    return {
      id: f.id, kind: f.kind, ok: f.ok, title: n.title, text: n.text, videoId: f.videoId, clipId: f.clipId,
      made: f.made, refunded: f.refunded, at: at.get(f.id) ?? new Date().toISOString(),
    }
  }).sort((x, y) => y.at.localeCompare(x.at)).slice(0, limit)
  return { running: a.running, items }
}
