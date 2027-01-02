import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { z } from 'zod'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { creditsMode } from '@/lib/credits'
import { getUserPlan, getUserPlanConfig } from '@/server/services/quota'
import { storageUsed } from '@/server/services/storage'
import { trialSummary } from '@/server/services/billing'
import { balance, ensureFreeGrant, recentLedger, sweep } from '@/server/services/credits'
import { accountFacts } from '@/server/services/notices'
import { refreshExpiry } from '@/server/services/expiry'
import type { ClipSummary, CreditRow, Me, Notices, User, Video } from './contract'

/**
 * What the app's read routes answer (plan stage 1), from the same tables and services as the website. Every query is
 * by the signed-in account: another account's video or clip is "Not found" (404), never shown.
 */

const notFound = () => Object.assign(new Error('Not found'), { status: 404, code: 'not_found' })
const iso = (d: unknown): string => new Date(d as string | Date).toISOString()
const isoOrNull = (d: unknown): string | null => (d == null || d === '' ? null : iso(d))
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const HOUR = 3_600_000
/** A file's signed link, the same for a whole hour (signed as at the hour's start): phones and the CDN keep a picture instead of fetching it at every look */
export const steadyLink = (key: string, now = Date.now()): Promise<string | null> =>
  getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 43200, signingDate: new Date(Math.floor(now / HOUR) * HOUR) }).catch(() => null)

/** Part of a list, newest first: `limit` of them, after the one `after` stands for (the last answer's `next`) */
export interface Page { limit: number; after: { at: string; id: string } | null }
/** ?limit=30&after=… . No limit: null, the whole list as before (app versions before pages) */
export function pageOf(req: Request): Page | null {
  const q = new URL(req.url).searchParams, limit = q.get('limit'), after = q.get('after')
  if (limit == null) return null
  const bad = Object.assign(new Error('That part of the list doesn’t exist.'), { status: 400, code: 'bad_request' })
  const n = Number(limit), [at, id] = (after ?? '').split('~')
  if (!Number.isInteger(n) || n < 1 || n > 100) throw bad
  if (after == null) return { limit: n, after: null }
  if (!/^\d{1,15}\.\d{6}$/.test(at) || !UUID.test(id ?? '')) throw bad
  return { limit: n, after: { at, id } }
}
/** One more row was asked for than the page holds: it tells that there is a next page */
function cut(rows: readonly Record<string, unknown>[], page: Page | null): { rows: readonly Record<string, unknown>[]; next: string | null } {
  if (!page || rows.length <= page.limit) return { rows, next: null }
  const kept = rows.slice(0, page.limit), last = kept[page.limit - 1]
  return { rows: kept, next: `${last.at}~${last.id}` }
}

/** A malformed id is just not found (it would make Postgres error) */
export function checkId(value: string): string {
  if (!UUID.test(value)) throw notFound()
  return value
}

export async function userRow(userId: string): Promise<z.infer<typeof User>> {
  const [u] = await sql`SELECT id, email, name, image FROM users WHERE id = ${userId}`
  if (!u) throw notFound()
  const photo = u.image as string | null
  return {
    id: u.id as string, email: u.email as string, name: (u.name as string | null) ?? null,
    image: photo?.startsWith('avatars/') ? `/api/account/photo?v=${photo.split('/').pop()!.slice(0, 8)}` : null,
  }
}

export async function me(userId: string): Promise<z.infer<typeof Me>> {
  const [user, planKey, plan, storageBytes, trial, counts] = await Promise.all([
    userRow(userId),
    getUserPlan(userId),
    getUserPlanConfig(userId),
    storageUsed(userId).catch(() => 0),
    trialSummary(userId).catch(() => ({ used: false, active: false, endsAt: null })),
    sql<{ videos: number; clips: number }[]>`
      SELECT (SELECT COUNT(*)::int FROM videos WHERE user_id = ${userId} AND role IS DISTINCT FROM 'asset') AS videos,
        (SELECT COUNT(*)::int FROM clips c JOIN videos v ON v.id = c.video_id WHERE v.user_id = ${userId}) AS clips`,
  ])
  let credits: z.infer<typeof Me>['credits'] = null
  if (creditsMode() !== 'off') {
    await ensureFreeGrant(userId)
    await sweep(userId)
    const b = await balance(userId)
    credits = { balance: b.balance, held: b.held, nextExpiry: b.nextExpiry ? { amount: b.nextExpiry.amount, at: iso(b.nextExpiry.at) } : null }
  }
  const [acct] = await sql<{ has_password: boolean; google: boolean | null; apple: boolean | null }[]>`
    SELECT u.password_hash IS NOT NULL AS has_password,
      bool_or(a.provider = 'google') AS google, bool_or(a.provider = 'apple') AS apple
    FROM users u LEFT JOIN accounts a ON a."userId" = u.id WHERE u.id = ${userId} GROUP BY u.id`
  return {
    user,
    account: { hasPassword: !!acct?.has_password, google: !!acct?.google, apple: !!acct?.apple },
    plan: {
      key: planKey, name: plan.name, storageBytes: plan.storageBytes, maxFileSizeBytes: plan.maxFileSizeBytes,
      maxClips: plan.maxClips ?? null, uploadsLimit: plan.uploadsLimit ?? null,
      retentionDays: (plan as { retentionDays?: number | null }).retentionDays ?? null, devices: plan.devices,
    },
    usage: { storageBytes, videos: counts[0]?.videos ?? 0, clips: counts[0]?.clips ?? 0 },
    credits,
    trial: { used: trial.used, active: trial.active, endsAt: isoOrNull(trial.endsAt) },
  }
}

// (the same rows as the dashboard's list: server/services/videos.ts listVideos, without editor assets and hooks)
const VIDEO_COLUMNS = sql`
  id, title, status, duration_ms, created_at, to_jsonb(videos)->>'poster_path' AS poster_path,
  download_progress, to_jsonb(videos)->>'error' AS error,
  (SELECT COUNT(*)::int FROM clips c WHERE c.video_id = videos.id) AS clip_count,
  to_jsonb(videos)->>'expires_at' AS expires_at, COALESCE((to_jsonb(videos)->>'kept')::boolean, false) AS kept,
  (SELECT j.status FROM jobs j WHERE j.type = 'transcribe' AND j.payload->>'video_id' = videos.id::text
     AND COALESCE(j.payload->>'clip_id', '') = '' ORDER BY j.created_at DESC LIMIT 1) AS reading_status`

async function videoOut(v: Record<string, unknown>): Promise<z.infer<typeof Video>> {
  const poster = v.poster_path ? await steadyLink(v.poster_path as string) : null
  return {
    id: v.id as string,
    title: (v.title as string | null) ?? null,
    status: v.status as string,
    durationMs: v.duration_ms == null ? null : Number(v.duration_ms),
    createdAt: iso(v.created_at),
    clipCount: Number(v.clip_count ?? 0),
    posterUrl: poster,
    downloadProgress: v.download_progress == null ? null : Number(v.download_progress),
    error: (v.error as string | null) ?? null,
    expiresAt: isoOrNull(v.expires_at),
    kept: !!v.kept,
    readingStatus: (['queued', 'processing', 'done', 'failed'] as const).find(x => x === v.reading_status) ?? null,
  }
}

export async function videos(userId: string, page: Page | null = null): Promise<{ videos: z.infer<typeof Video>[]; next: string | null }> {
  if (!page?.after) await refreshExpiry(userId, { soon: true }).catch(() => {})
  const rows = await sql`
    SELECT ${VIDEO_COLUMNS}, extract(epoch FROM created_at)::numeric(21, 6)::text AS at FROM videos
    WHERE user_id = ${userId} AND role <> 'asset' AND to_jsonb(videos)->>'hook_for_clip' IS NULL
      ${page?.after ? sql`AND (extract(epoch FROM created_at)::numeric(21, 6), id) < (${page.after.at}::numeric, ${page.after.id}::uuid)` : sql``}
    ORDER BY created_at DESC, id DESC ${page ? sql`LIMIT ${page.limit + 1}` : sql``}`
  const part = cut(rows, page)
  return { videos: await Promise.all(part.rows.map(videoOut)), next: part.next }
}

export async function video(userId: string, videoId: string): Promise<z.infer<typeof Video>> {
  const [row] = await sql`
    SELECT ${VIDEO_COLUMNS} FROM videos
    WHERE id = ${checkId(videoId)} AND user_id = ${userId} AND to_jsonb(videos)->>'hook_for_clip' IS NULL`
  if (!row) throw notFound()
  return videoOut(row)
}

// (the same facts as the clip board's cards: app/videos/[videoId]/page.tsx)
const CLIP_COLUMNS = sql`
  c.id, c.video_id, c.title, c.start_ms, c.end_ms, c.status, c.output_storage_path, c.created_at,
  (to_jsonb(c)->>'ai_edit_job_id') IS NOT NULL AS auto,
  COALESCE((to_jsonb(c)->>'favorite')::boolean, false) AS favorite,
  to_jsonb(c)->>'ai_reason' AS reason,
  COALESCE(to_jsonb(c)->'layers'->>'editedSinceExport' = 'true', false) AS changed,
  COALESCE(to_jsonb(c)->'layers'->>'opened' = 'true', false) AS opened,
  (to_jsonb(c)->>'ai_score')::int AS score, to_jsonb(c)->>'post_caption' AS post_caption, to_jsonb(c)->'hashtags' AS hashtags`

async function clipOut(c: Record<string, unknown>): Promise<z.infer<typeof ClipSummary>> {
  const exported = c.status === 'done' && !!c.output_storage_path
  // (not the steady link: a new export takes the old one's place under the same name)
  const videoUrl = exported
    ? await getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: c.output_storage_path as string }), { expiresIn: 43200 }).catch(() => null)
    : null
  return {
    id: c.id as string,
    videoId: c.video_id as string,
    title: (c.title as string | null) ?? null,
    startMs: Number(c.start_ms),
    endMs: Number(c.end_ms),
    status: (c.status as string | null) ?? 'draft',
    exported,
    changedSinceExport: !!c.changed,
    auto: !!c.auto,
    edited: !!c.opened,
    favorite: !!c.favorite,
    reason: (c.reason as string | null) ?? null,
    createdAt: iso(c.created_at),
    durationMs: Math.max(0, Number(c.end_ms) - Number(c.start_ms)),
    score: c.score == null ? null : Number(c.score),
    postCaption: (c.post_caption as string | null) ?? null,
    hashtags: Array.isArray(c.hashtags) ? (c.hashtags as unknown[]).filter((h): h is string => typeof h === 'string') : null,
    videoUrl,
  }
}

/** A list of clips, each with where it came from: the suggestion log says which were Ask AI's (no log yet: cut by hand) */
async function listOut(rows: readonly Record<string, unknown>[]): Promise<z.infer<typeof ClipSummary>[]> {
  const from = new Map(rows.length ? (await sql<{ clip_id: string; source: string }[]>`
    SELECT DISTINCT ON (clip_id) clip_id, source FROM ai_suggestion_events
    WHERE video_id = ANY(${[...new Set(rows.map(r => r.video_id as string))]}) AND clip_id = ANY(${rows.map(r => r.id as string)}) AND event = 'used' ORDER BY clip_id, created_at DESC`.catch(() => [])).map(r => [r.clip_id, r.source]) : [])
  return Promise.all(rows.map(async r => {
    const source = from.get(r.id as string)
    return { ...await clipOut(r), origin: r.auto ? 'auto' as const : source === 'clip_search' ? 'ask' as const : source === 'best_moments' ? 'best' as const : 'yours' as const }
  }))
}

export async function clipsOf(userId: string, videoId: string): Promise<z.infer<typeof ClipSummary>[]> {
  await video(userId, videoId)
  const rows = await sql`
    SELECT ${CLIP_COLUMNS} FROM clips c JOIN videos v ON v.id = c.video_id
    WHERE c.video_id = ${videoId} AND v.user_id = ${userId}
    ORDER BY c.start_ms, c.created_at`
  return listOut(rows)
}

/** Every clip of the account, newest first (the app's Clips tab) */
export async function allClips(userId: string, page: Page | null = null): Promise<{ clips: z.infer<typeof ClipSummary>[]; next: string | null }> {
  const rows = await sql`
    SELECT ${CLIP_COLUMNS}, extract(epoch FROM c.created_at)::numeric(21, 6)::text AS at FROM clips c JOIN videos v ON v.id = c.video_id
    WHERE v.user_id = ${userId} AND v.role IS DISTINCT FROM 'asset'
      ${page?.after ? sql`AND (extract(epoch FROM c.created_at)::numeric(21, 6), c.id) < (${page.after.at}::numeric, ${page.after.id}::uuid)` : sql``}
    ORDER BY c.created_at DESC, c.id DESC LIMIT ${page ? page.limit + 1 : 100}`
  const part = cut(rows, page)
  return { clips: await listOut(part.rows), next: part.next }
}

export async function clip(userId: string, clipId: string): Promise<z.infer<typeof ClipSummary>> {
  const [row] = await sql`
    SELECT ${CLIP_COLUMNS} FROM clips c JOIN videos v ON v.id = c.video_id
    WHERE c.id = ${checkId(clipId)} AND v.user_id = ${userId}`
  if (!row) throw notFound()
  return clipOut(row)
}

export async function notices(userId: string): Promise<z.infer<typeof Notices>> {
  const f = await accountFacts(userId)
  return {
    plan: f.plan,
    topPlan: f.topPlan,
    credits: f.credits ? { balance: f.credits.balance, expiring: f.credits.expiring ? { amount: f.credits.expiring.amount, at: iso(f.credits.expiring.at) } : null } : null,
    trial: { active: f.trial.active, endsAt: isoOrNull(f.trial.endsAt) },
    renewalFailed: f.renewalFailed ? { planName: f.renewalFailed.planName, at: iso(f.renewalFailed.at) } : null,
    storage: f.storage,
  }
}

export async function creditHistory(userId: string, limit = 50): Promise<z.infer<typeof CreditRow>[]> {
  if (creditsMode() === 'off') return []
  const rows = await recentLedger(userId, limit)
  // (shadow rows: what a job would have cost while credits were only being measured, never charged)
  return rows.filter(r => !r.shadow).map(r => ({
    id: String(r.id), delta: Number(r.delta), reason: r.reason, note: r.note ?? null, refName: r.refName ?? null, createdAt: iso(r.createdAt),
  }))
}
