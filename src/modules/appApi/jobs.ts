import { createHash } from 'node:crypto'
import type { z } from 'zod'
import sql from '@/lib/db'
import type { RunningJobs } from './contract'

/** The wait until the next look: 4 s for what just began, longer the longer it has run, 20 s at most */
export const askAgain = (ageMs: number) => Math.round(Math.min(20_000, 4_000 + Math.max(0, ageMs) / 20))

interface Row { id: string; kind: 'reading' | 'clips' | 'export'; status: string; video_id: string; clip_id: string | null; progress: number | null; stage: string | null; age: number; mark: string }

/**
 * What is under way for this person (videos coming in or being read, Make my clips, exports), with no signed links and no
 * lists: the app looks here every few seconds and asks for the page itself only when `mark` changes. One database question.
 */
export async function runningJobs(userId: string): Promise<z.infer<typeof RunningJobs>> {
  const rows = await sql<Row[]>`
    WITH mine AS (
      SELECT j.id, j.type, j.status, j.created_at, j.payload FROM jobs j
      WHERE j.status IN ('queued', 'processing') AND j.type IN ('transcribe', 'ai_edit', 'render'))
    SELECT v.id::text AS id, 'reading' AS kind, CASE WHEN j.status = 'queued' THEN 'queued' ELSE 'processing' END AS status, v.id AS video_id, NULL::text AS clip_id,
        NULLIF(v.download_progress, 100)::float AS progress, NULL::text AS stage,
        (extract(epoch FROM now() - COALESCE(j.created_at, v.created_at)) * 1000)::float AS age, v.status AS mark
      FROM videos v LEFT JOIN LATERAL (SELECT * FROM mine m WHERE m.type = 'transcribe' AND m.payload->>'video_id' = v.id::text
        AND COALESCE(m.payload->>'clip_id', '') = '' ORDER BY m.created_at DESC LIMIT 1) j ON true
      WHERE v.user_id = ${userId} AND v.role <> 'asset' AND to_jsonb(v)->>'hook_for_clip' IS NULL
        AND (j.id IS NOT NULL OR (v.status NOT IN ('ready', 'failed', 'awaiting_ok') AND v.created_at > now() - interval '1 day'))
    UNION ALL
    SELECT a.id::text, 'clips', CASE WHEN m.status = 'queued' THEN 'queued' ELSE 'processing' END, a.video_id, NULL, a.progress::float, to_jsonb(a)->'stage'->>'text',
        (extract(epoch FROM now() - m.created_at) * 1000)::float, a.status
      FROM mine m JOIN ai_edit_jobs a ON a.id::text = m.payload->>'ai_edit_job_id' JOIN videos v ON v.id = a.video_id
      WHERE m.type = 'ai_edit' AND v.user_id = ${userId}
    UNION ALL
    SELECT m.id::text, 'export', CASE WHEN m.status = 'queued' THEN 'queued' ELSE 'processing' END, c.video_id, c.id::text, NULL, NULL,
        (extract(epoch FROM now() - m.created_at) * 1000)::float, c.status
      FROM mine m JOIN clips c ON c.id::text = m.payload->>'clip_id' JOIN videos v ON v.id = c.video_id
      WHERE m.type = 'render' AND v.user_id = ${userId}
    ORDER BY 2, 1`
  return {
    jobs: rows.map(r => ({
      id: r.id, kind: r.kind, status: r.status as 'queued' | 'processing', videoId: r.video_id, clipId: r.clip_id,
      progress: r.progress == null ? null : Math.round(r.progress), stage: r.stage,
    })),
    mark: createHash('md5').update(rows.map(r => [r.kind, r.id, r.status, r.mark].join(':')).join('|')).digest('hex').slice(0, 12),
    askAgainMs: rows.length ? askAgain(Math.min(...rows.map(r => r.age))) : null,
  }
}
