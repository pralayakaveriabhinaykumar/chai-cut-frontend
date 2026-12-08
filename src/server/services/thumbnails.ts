import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { brandPalette, showHandle, type BrandKitData } from '@/lib/shared/brandKit'
import { cleanChoice, type ThumbBrand, type ThumbChoice, type ThumbPhoto, type ThumbPlan, type ThumbState } from '@/modules/thumbnail/types'

// ── Thumbnails of clips (clip board, editor Post tool) ────────────────────────
// The worker writes the words and cuts out the photos (shortcut-b jobs/thumbnail.ts → clip_thumbnails); the
// browser draws the covers from them (modules/thumbnail). Nothing runs until the button is pressed, and a
// clip that has its thumbnail gets the saved one back: a new AI call only on "Make again".

const MAX_CLIPS = 30
/** New thumbnails an account can make in 24 hours (no credits are charged yet: this keeps a script from running up the AI bill) */
const PER_DAY = 60
const STUCK = '4 minutes'
const err = (message: string, status: number) => Object.assign(new Error(message), { status, expose: true })
const noTable = (e: unknown) => (e as { code?: string })?.code === '42P01'
const sign = (key: string) => getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 6 * 3600 })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function clipIdsOf(raw: unknown): string[] {
  const ids = [...new Set((Array.isArray(raw) ? raw : []).filter((x): x is string => typeof x === 'string' && UUID.test(x)))]
  if (!ids.length) throw err('No clips selected', 400)
  if (ids.length > MAX_CLIPS) throw err(`You can make thumbnails for up to ${MAX_CLIPS} clips at a time`, 400)
  return ids
}

interface Clip { id: string; start_ms: number; end_ms: number; title: string | null; hook_text: string | null; video_id: string; kit: string | null }
async function ownClips(userId: string, ids: string[]): Promise<Clip[]> {
  const rows = await sql<(Clip & { brand?: { kit_id?: string } | null })[]>`
    SELECT c.* FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ANY(${ids}) AND v.user_id = ${userId}`
  if (rows.length !== ids.length) throw err('Clip not found', 404)
  return ids.map(id => rows.find(r => r.id === id)!).map(c => ({ ...c, kit: c.brand?.kit_id ?? null }))
}

/** Each clip's brand: its own kit, else the account's default one */
async function brandsOf(userId: string, kits: Array<string | null>): Promise<Map<string | null, ThumbBrand | null>> {
  const [{ usableKit }, { defaultBrandKit }] = await Promise.all([import('./brandApply'), import('./brandKits')])
  const look = async (d: BrandKitData | null): Promise<ThumbBrand | null> => d && {
    logo: d.logo.path ? await sign(d.logo.path).catch(() => null) : null, ratio: d.logo.ratio, name: showHandle(d.handle), colors: brandPalette(d).slice(0, 2),
  }
  const fallback = defaultBrandKit(userId).then(look).catch(() => null)
  return new Map(await Promise.all([...new Set(kits)].map(async id => {
    const kit = id ? await usableKit(userId, id).catch(() => null) : null
    return [id, kit ? await look(kit.data) : await fallback] as const
  })))
}

interface Row { clip_id: string; status: 'queued' | 'running' | 'done' | 'failed'; more: boolean; plan: ThumbPlan | null; photos: Array<Omit<ThumbPhoto, 'url' | 'bg'> & { key: string; bg_key: string }> | null; choice: ThumbChoice | null; clip_start_ms: number | null; clip_end_ms: number | null; stopped: boolean }

async function statesOf(userId: string, clips: Clip[]): Promise<ThumbState[]> {
  const ids = clips.map(c => c.id)
  let rows: Row[]
  try {
    rows = await sql<Row[]>`
      SELECT t.*, (t.status IN ('queued', 'running') OR t.more) AND (
        -- waiting its turn in the queue isn't stuck; a run not heard from is, and so is one whose job is gone or failed
        (t.status <> 'queued' AND t.updated_at < now() - ${STUCK}::interval) OR coalesce(j.status, 'failed') IN ('failed', 'done')) AS stopped
      FROM clip_thumbnails t LEFT JOIN LATERAL (
        SELECT status FROM jobs WHERE type = 'thumbnail' AND payload->>'clip_id' = t.clip_id::text ORDER BY created_at DESC LIMIT 1) j ON true
      WHERE t.clip_id = ANY(${ids})`
  } catch (e) {
    if (noTable(e)) return clips.map(c => ({ clip_id: c.id, status: 'unavailable' }))
    throw e
  }
  const done = rows.filter(r => r.status === 'done' && r.plan && r.photos?.length)
  const brands = done.length ? await brandsOf(userId, clips.filter(c => done.some(r => r.clip_id === c.id)).map(c => c.kit)) : new Map()
  return Promise.all(clips.map(async (c): Promise<ThumbState> => {
    const r = rows.find(x => x.clip_id === c.id)
    if (!r) return { clip_id: c.id, status: 'none' }
    if (!done.includes(r)) return { clip_id: c.id, status: r.status === 'failed' || r.status === 'done' || r.stopped ? 'failed' : r.status }
    return {
      clip_id: c.id, status: 'done', more: r.more && !r.stopped, plan: r.plan!, choice: r.choice, brand: brands.get(c.kit) ?? null,
      photos: await Promise.all(r.photos!.map(async ({ key, bg_key, ...p }) => ({ ...p, url: await sign(key), bg: await sign(bg_key) }))),
      // (the clip's start or end moved since: the cover stays, "Make again" is offered)
      changed: r.clip_start_ms !== c.start_ms || r.clip_end_ms !== c.end_ms,
    }
  }))
}

export async function getThumbnails(userId: string, rawIds: unknown): Promise<ThumbState[]> {
  return statesOf(userId, await ownClips(userId, clipIdsOf(rawIds)))
}

/** Starts the clips that have no thumbnail yet (`again`: those that have one too); the others come back as saved */
export async function makeThumbnails(userId: string, rawIds: unknown, again = false): Promise<ThumbState[]> {
  const clips = await ownClips(userId, clipIdsOf(rawIds))
  const now = await statesOf(userId, clips)
  if (now.some(s => s.status === 'unavailable')) return now
  const todo = clips.filter((_, i) => now[i].status === 'none' || now[i].status === 'failed' || (again && now[i].status === 'done' && !now[i].more))
  if (!todo.length) return now

  // Its words come from its captions; a clip without any can still use its title
  const spoken = new Set((await sql<{ id: string }[]>`
    SELECT c.id FROM clips c WHERE c.id = ANY(${todo.map(c => c.id)}) AND EXISTS (
      SELECT 1 FROM transcript_words w WHERE w.start_ms >= c.start_ms AND w.start_ms < c.end_ms
        AND w.transcript_id = (SELECT id FROM transcripts WHERE video_id = c.video_id ORDER BY created_at DESC LIMIT 1))`).map(r => r.id))
  const ready = todo.filter(c => spoken.has(c.id) || c.hook_text?.trim() || c.title?.trim())
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM jobs WHERE type = 'thumbnail' AND payload->>'user_id' = ${userId} AND created_at > now() - interval '24 hours'`
  if (ready.length && n + ready.length > PER_DAY) throw err(`You can make ${PER_DAY} new thumbnails a day. Try again tomorrow.`, 429)

  for (const c of ready) {
    await sql.begin(async tx => {
      // One run at a time for a clip: pressed twice, or in two tabs, is one job
      const [row] = await tx`
        INSERT INTO clip_thumbnails (clip_id, status) VALUES (${c.id}, 'queued')
        ON CONFLICT (clip_id) DO UPDATE SET status = 'queued', more = false, error = NULL, updated_at = now()
          WHERE clip_thumbnails.status NOT IN ('queued', 'running') OR ${now.find(s => s.clip_id === c.id)?.status === 'failed'}
        RETURNING clip_id`
      if (row) await tx`INSERT INTO jobs (type, payload, status) VALUES ('thumbnail', ${tx.json({ clip_id: c.id, video_id: c.video_id, user_id: userId })}, 'queued')`
    })
  }
  const after = ready.length ? await statesOf(userId, clips) : now
  const silent = new Set(todo.filter(c => !ready.includes(c)).map(c => c.id))
  return after.map(s => (silent.has(s.clip_id) ? { clip_id: s.clip_id, status: 'no_words' } : s))
}

/** Keeps what was chosen and typed for a clip's cover */
export async function saveThumbnail(userId: string, clipId: string, body: unknown): Promise<{ ok: true }> {
  await ownClips(userId, clipIdsOf([clipId]))
  const choice = cleanChoice(body)
  await sql`UPDATE clip_thumbnails SET choice = ${sql.json(choice as never)} WHERE clip_id = ${clipId} AND status = 'done'`
  return { ok: true }
}

/** The stored files of these clips' thumbnails, to delete with them (read before the rows go) */
export async function thumbnailKeys(clipIds: string[]): Promise<string[]> {
  if (!clipIds.length) return []
  try {
    const rows = await sql<{ photos: Row['photos'] }[]>`SELECT photos FROM clip_thumbnails WHERE clip_id = ANY(${clipIds}) AND photos IS NOT NULL`
    return rows.flatMap(r => (r.photos ?? []).flatMap(p => [p.key, p.bg_key]))
  } catch (e) {
    if (!noTable(e)) console.error('[thumbnails] files not listed:', e)
    return []
  }
}
