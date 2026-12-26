/**
 * Spec 015 stage 3 (FR-18, plan 4.1): the editing copy in pieces — the website side.
 * GET lists a video's pieces in a range (signed links for ready ones, their last_opened_at bumped: the
 * cleanup of unopened pieces, T037, keeps opened ones); POST makes the missing ones: a `copy_pieces` row
 * `queued` and a `proxy` job with a range (the worker's copy lane makes the file and sets the row ready).
 *
 * Switch: COPY_MODE=range. Unset / 'full' → the route answers `{ pieces: [], mode: 'full' }` / 409 and
 * nothing here runs (today: one whole-video copy, requested by the editor through /proxy).
 */
import type postgres from 'postgres'
import { copyMode, missingPieces, parsePieceRange, piecesForRange, type PieceStatus } from '@/modules/editor/copyPieces'

export const COPY_URL_TTL_S = 43_200

type Db = postgres.Sql
export interface CopyDeps {
  db: Db
  /** A signed GET link for an R2 key */
  sign: (key: string) => Promise<string>
}

export function copyRangeOn(): boolean {
  return copyMode(process.env.COPY_MODE) === 'range'
}

/** The contract's table (the worker's copy lane makes the same, IF NOT EXISTS: deploy order doesn't matter) */
export const COPY_PIECES_SQL = `
  CREATE TABLE IF NOT EXISTS copy_pieces (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id uuid NOT NULL,
    start_ms int NOT NULL,
    end_ms int NOT NULL,
    height int NOT NULL,
    r2_key text,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'making', 'ready', 'failed')),
    created_at timestamptz DEFAULT now(),
    last_opened_at timestamptz,
    UNIQUE (video_id, start_ms, end_ms, height)
  )`

let ready: Promise<void> | null = null
/** Made once per process, on first use (the same way as billingSchema.ts); a given db (tests) every call */
export function ensureCopyPiecesSchema(db?: Db): Promise<void> {
  if (db) return db.unsafe(COPY_PIECES_SQL).then(() => {})
  ready ??= (async () => { const real = (await defaultDeps()).db; await real.unsafe(COPY_PIECES_SQL) })()
    .catch(err => { ready = null; throw err })
  return ready
}

async function defaultDeps(): Promise<CopyDeps> {
  const [{ default: db }, { r2, R2_BUCKET }, { GetObjectCommand }, { getSignedUrl }] = await Promise.all([
    import('@/lib/db'), import('@/lib/r2'), import('@aws-sdk/client-s3'), import('@aws-sdk/s3-request-presigner'),
  ])
  return { db, sign: key => getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: COPY_URL_TTL_S }) }
}

const fail = (message: string, status: number) => Object.assign(new Error(message), { status })

interface VideoRow { id: string; user_id: string; status: string; storage_path: string | null; duration_ms: number | null; stock_ref: string | null }

async function ownedVideo(db: Db, userId: string, videoId: string): Promise<VideoRow> {
  const [v] = await db<VideoRow[]>`
    SELECT id, user_id, status, storage_path, duration_ms, to_jsonb(videos)->>'stock_ref' AS stock_ref
    FROM videos WHERE id = ${videoId}`
  if (!v || v.user_id !== userId) throw fail('Not found', 404)
  return v
}

interface PieceRow { id: string; start_ms: number; end_ms: number; height: number; status: PieceStatus; r2_key: string | null }

function piecesIn(db: Db, videoId: string, fromMs: number, toMs: number) {
  return db<PieceRow[]>`
    SELECT id, start_ms, end_ms, height, status, r2_key FROM copy_pieces
    WHERE video_id = ${videoId} AND start_ms < ${toMs} AND end_ms > ${fromMs}
    ORDER BY start_ms, height`
}

export interface PieceOut { start_ms: number; end_ms: number; height: number; status: PieceStatus; url?: string }

/** GET: the pieces in [from, to) (all of the video when not given); ready ones signed and marked opened */
export async function getCopyPieces(userId: string, videoId: string, fromMs: number | null, toMs: number | null, deps?: CopyDeps): Promise<{ pieces: PieceOut[] }> {
  const d = deps ?? (await ensureCopyPiecesSchema(), await defaultDeps())
  await ownedVideo(d.db, userId, videoId)
  const rows = await piecesIn(d.db, videoId, Math.max(0, fromMs ?? 0), toMs ?? 2_147_483_647)
  const readyRows = rows.filter(r => r.status === 'ready' && r.r2_key)
  if (readyRows.length) {
    await d.db`UPDATE copy_pieces SET last_opened_at = now() WHERE id = ANY(${readyRows.map(r => r.id)})`.catch(() => {})
  }
  const pieces = await Promise.all(rows.map(async (r): Promise<PieceOut> => {
    const base = { start_ms: r.start_ms, end_ms: r.end_ms, height: r.height, status: r.status }
    if (r.status !== 'ready' || !r.r2_key) return base
    const url = await d.sign(r.r2_key).catch(() => undefined)
    return url ? { ...base, url } : base
  }))
  return { pieces }
}

/**
 * POST: the grid pieces in [from, to) with no row at this height (or a failed one) made `queued`, nearest
 * the playhead (at_ms) first, at most MAX_PIECES_PER_REQUEST, each with one `proxy` range job. Jobs are
 * inserted one by one (each its own created_at), so the queue takes the nearest first.
 */
export async function requestCopyPieces(userId: string, videoId: string, body: unknown, deps?: CopyDeps): Promise<{ queued: Array<{ start_ms: number; end_ms: number; height: number }> }> {
  const d = deps ?? (await ensureCopyPiecesSchema(), await defaultDeps())
  const req = parsePieceRange(body)
  const v = await ownedVideo(d.db, userId, videoId)
  if (!req) throw fail('Bad range', 400)
  // (the original must be in storage: the copy is made from it)
  if (v.status !== 'ready' || !v.storage_path || v.stock_ref || !v.duration_ms || v.duration_ms <= 0) {
    throw fail('This video has no editing copy to make yet.', 409)
  }
  const grid = piecesForRange(req.from_ms, req.to_ms, v.duration_ms)
  if (!grid.length) return { queued: [] }
  const rows = await piecesIn(d.db, videoId, grid[0].start_ms, grid[grid.length - 1].end_ms)
  const queued: Array<{ start_ms: number; end_ms: number; height: number }> = []
  for (const p of missingPieces(grid, rows, req.height, req.at_ms)) {
    // (a row made by another tab meanwhile, still going: left alone; a failed one: queued again)
    const [row] = await d.db<{ id: string }[]>`
      INSERT INTO copy_pieces (video_id, start_ms, end_ms, height, status)
      VALUES (${videoId}, ${p.start_ms}, ${p.end_ms}, ${req.height}, 'queued')
      ON CONFLICT (video_id, start_ms, end_ms, height) DO UPDATE SET status = 'queued'
        WHERE copy_pieces.status = 'failed'
      RETURNING id`
    if (!row) continue
    const payload = { video_id: videoId, range: { start_ms: p.start_ms, end_ms: p.end_ms }, height: req.height, piece_id: row.id }
    try {
      await d.db`
        INSERT INTO jobs (type, payload, status)
        SELECT 'proxy', ${d.db.json(payload)}, 'queued'
        WHERE NOT EXISTS (
          SELECT 1 FROM jobs WHERE type = 'proxy' AND status IN ('queued', 'processing') AND payload->>'piece_id' = ${row.id}
        )`
    } catch (err) {
      // (no job: the row back to failed, so the next ask makes it again; the editor plays the original)
      await d.db`UPDATE copy_pieces SET status = 'failed' WHERE id = ${row.id} AND status = 'queued'`.catch(() => {})
      console.error('[copy-pieces] job not queued', err)
      continue
    }
    queued.push({ start_ms: p.start_ms, end_ms: p.end_ms, height: req.height })
  }
  return { queued }
}

type Answer = { status: number; body: Record<string, unknown> }

function msParam(q: URLSearchParams, name: string): number | null | undefined {
  const raw = q.get(name)
  if (raw === null || raw === '') return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined
}

/** The route's GET. COPY_MODE not 'range' → `{ pieces: [], mode: 'full' }` without touching the database (today) */
export async function copyPiecesGet(userId: string, videoId: string, q: URLSearchParams, deps?: CopyDeps): Promise<Answer> {
  if (!copyRangeOn()) return { status: 200, body: { pieces: [], mode: 'full' } }
  const from = msParam(q, 'from_ms'), to = msParam(q, 'to_ms')
  if (from === undefined || to === undefined) return { status: 400, body: { error: 'Bad range' } }
  const { pieces } = await getCopyPieces(userId, videoId, from, to, deps)
  return { status: 200, body: { pieces, mode: 'range' } }
}

/** The route's POST. COPY_MODE not 'range' → 409 without touching the database (the editor uses /proxy as today) */
export async function copyPiecesPost(userId: string, videoId: string, body: unknown, deps?: CopyDeps): Promise<Answer> {
  if (!copyRangeOn()) return { status: 409, body: { error: 'Copies in pieces are off.', mode: 'full' } }
  const { queued } = await requestCopyPieces(userId, videoId, body, deps)
  return { status: 200, body: { queued, mode: 'range' } }
}
