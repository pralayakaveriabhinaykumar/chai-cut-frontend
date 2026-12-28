import { DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { r2, R2_BUCKET } from '@/lib/r2'
import sql from '@/lib/db'
import { creditsMode, REEL_TEMPLATE_CREDITS } from '@/lib/credits'
import { REEL_FOLDER, REEL_MAX_BYTES, reelTemplatesOn } from '@/lib/reelTemplateRules'
import { cleanTemplate, type ReelTemplate } from '@/lib/shared/reelTemplate/template'
import { charge, ensureCreditsSchema, linkJob, release } from './credits'

// ── "Use template" (spec 014): how a reel was edited, kept as a template ─────────────────────────────────
// The person uploads a reel they downloaded (ingest.ts, `template`), this queues the worker's extract_template
// job, which reads it, saves the template and deletes the reel. 5 credits (owner, 28 Dec 2026), taken with the job
// and given back when it fails (credits.ts sweep, by the job). Using a saved template is free: reelTemplateUse.ts.
// Behind a switch: REEL_TEMPLATES=on.

export type ReelStatus = 'queued' | 'reading' | 'ready' | 'failed'
export interface Reel { id: string; status: ReelStatus; template: ReelTemplate | null; missing: string[]; error: string | null; created_at: Date }
/** The reel's file in storage (its size, null when it isn't there) */
export interface ReelStore { size(key: string): Promise<number | null>; remove(key: string): Promise<void> }

export const problem = (message: string, status: number, more: object = {}) => Object.assign(new Error(message), { status, expose: true, ...more })
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const NOT_READ = 'We could not read this reel. Please try another one. You were not charged.'
const OLD = 'This template is from an older version. Please read this reel again.'

const inR2: ReelStore = {
  async size(Key) {
    try { return (await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key }))).ContentLength ?? 0 } catch (e) {
      if ((e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404) return null
      throw e
    }
  },
  async remove(Key) { await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key })) },
}

/** Off: as if it were not there */
export function needOn() { if (!reelTemplatesOn()) throw problem('Not found', 404) }
/** The tables come with the worker that reads reels (its start-up adds them) */
export function notReady(err: unknown): never {
  if ((err as { code?: string })?.code === '42P01') throw problem('Templates are being set up. Please try again in a few minutes.', 503)
  throw err
}

/** Starts reading an uploaded reel. The same upload started again gives the same reel, and is paid once (FR-06) */
export async function startReel(userId: string, body: { key?: unknown; pay?: unknown }, store: ReelStore = inR2): Promise<{ id: string }> {
  needOn()
  const key = body.key
  if (typeof key !== 'string' || !key.startsWith(`${REEL_FOLDER}${userId}/`) || key.includes('..')) throw problem('Not your upload', 403)
  const saved = async () => (await sql<{ id: string }[]>`SELECT id FROM reel_templates WHERE user_id = ${userId} AND source_key = ${key}`)[0]
  try {
    const before = await saved()
    if (before) return before
    const size = await store.size(key)
    if (!size) throw problem('Your upload could not be found. Please upload the reel again.', 404)
    if (size > REEL_MAX_BYTES) {
      await store.remove(key).catch(() => {})
      throw problem('This reel is too big. Please pick one under 200 MB.', 413)
    }
    const mode = creditsMode()
    if (mode === 'on' && body.pay !== true) {
      throw problem(`Reading a reel costs ${REEL_TEMPLATE_CREDITS} credits. You only pay if it can be read.`, 402, { code: 'reel_cost', credits: REEL_TEMPLATE_CREDITS })
    }
    if (mode !== 'off') await ensureCreditsSchema()
    const made = await sql.begin(async tx => {
      // (two starts at once: the second waits here for the first, then finds its row)
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO reel_templates (user_id, source_key) VALUES (${userId}, ${key}) ON CONFLICT (user_id, source_key) DO NOTHING RETURNING id`
      if (!row) return null
      const hold = mode === 'off' ? null : await charge(userId, { amount: REEL_TEMPLATE_CREDITS, refType: 'reel', refId: row.id, note: 'Read a reel into a template' }, tx)
      const [job] = await tx<{ id: string }[]>`
        INSERT INTO jobs (type, payload, status) VALUES ('extract_template', ${tx.json({ template_id: row.id, user_id: userId })}, 'queued') RETURNING id`
      if (hold) {
        await linkJob(hold.id, job.id, tx)
        await tx`UPDATE reel_templates SET hold_id = ${hold.id} WHERE id = ${row.id}`
      }
      return row
    })
    return made ?? (await saved())
  } catch (e) { return notReady(e) }
}

type Row = { id: string; status: ReelStatus; template: unknown; missing: string[]; error: string | null; created_at: Date; job: string | null }
const rowsOf = (userId: string, id?: string) => sql<Row[]>`
  SELECT t.id, t.status, t.template, t.missing, t.error, t.created_at,
    (SELECT j.status FROM jobs j WHERE j.type = 'extract_template' AND j.payload->>'template_id' = t.id::text ORDER BY j.created_at DESC LIMIT 1) AS job
  FROM reel_templates t WHERE t.user_id = ${userId} ${id ? sql`AND t.id = ${id}` : sql``} ORDER BY t.created_at DESC LIMIT 100`

function reelOf({ job, ...r }: Row): Reel {
  if (r.status === 'ready') {
    const template = cleanTemplate(r.template)
    return template ? { ...r, template, error: null } : { ...r, status: 'failed', template: null, error: OLD }
  }
  // (its job ended without a word: the worker was stopped for good)
  const lost = r.status !== 'failed' && (job === 'failed' || job === 'done')
  return { ...r, template: null, ...(lost || r.status === 'failed' ? { status: 'failed' as const, error: r.error ?? NOT_READ } : {}) }
}

export async function getReel(userId: string, id: string): Promise<Reel> {
  needOn()
  const [row] = UUID.test(id) ? await rowsOf(userId, id).catch(notReady) : []
  if (!row) throw problem('Template not found', 404)
  return reelOf(row)
}

export async function listReels(userId: string): Promise<Reel[]> {
  needOn()
  return (await rowsOf(userId).catch(notReady)).map(reelOf)
}

/** Deletes a template. Still waiting: stopped and not paid for. Clips made from it stay */
export async function removeReel(userId: string, id: string, store: ReelStore = inR2): Promise<void> {
  const reel = await getReel(userId, id)
  const key = await sql.begin(async tx => {
    if (reel.status === 'queued' || reel.status === 'reading') {
      const [stopped] = await tx<{ id: string }[]>`
        UPDATE jobs SET status = 'failed', error = 'Cancelled by you' WHERE type = 'extract_template' AND payload->>'template_id' = ${id} AND status = 'queued' RETURNING id`
      if (!stopped) throw problem('Your reel is being read. You can delete it in a minute.', 409)
    }
    const [row] = await tx<{ source_key: string; hold_id: string | null }[]>`DELETE FROM reel_templates WHERE id = ${id} AND user_id = ${userId} RETURNING source_key, hold_id`
    if (row?.hold_id && (reel.status === 'queued' || reel.status === 'reading')) await release(row.hold_id, tx)
    return row?.source_key
  })
  if (key) await store.remove(key).catch(e => console.error('[reel] the file could not be removed:', e instanceof Error ? e.message : e))
}
