import type { Sql, TransactionSql } from 'postgres'
import sql from '@/lib/db'

/**
 * A clip's version (plan 5.2): a fingerprint of everything an editor can change, worked out from the rows themselves, so
 * it changes whoever wrote them (the website, the phone, a job) and a new column counts by itself. Left out: what is no
 * edit (opened, exported since, the key words an export picks, a reading's own notes, Sub-edit's choices: a
 * reading writes those too, and a plan's parts are in the rows).
 */
export async function clipVersion(clipId: string, db: Sql | TransactionSql = sql): Promise<string> {
  const [r] = await (db as Sql)<{ v: string }[]>`
    WITH s AS (SELECT * FROM segments WHERE clip_id = ${clipId}),
      b AS (SELECT * FROM crop_boxes WHERE segment_id IN (SELECT id FROM s))
    SELECT md5(concat_ws('|',
      (SELECT (to_jsonb(c)->'start_ms')::text || (to_jsonb(c)->'end_ms')::text || jsonb_build_array(
          to_jsonb(c)->'trim_ranges', to_jsonb(c)->'brand', to_jsonb(c)->'look', to_jsonb(c)->'remove_fillers',
          to_jsonb(c)->'original_volume', to_jsonb(c)->'original_muted', NULL::jsonb,
          CASE WHEN jsonb_typeof(to_jsonb(c)->'layers') = 'object'
            THEN (to_jsonb(c)->'layers') - ARRAY['opened', 'editedSinceExport', 'staleBeforeExport', 'end'] END)::text
        FROM clips c WHERE c.id = ${clipId}),
      (SELECT jsonb_agg(to_jsonb(s) - 'created_at' ORDER BY s.id)::text FROM s),
      (SELECT jsonb_agg(to_jsonb(b) - 'created_at' ORDER BY b.id)::text FROM b),
      (SELECT jsonb_agg(to_jsonb(k) - 'id' ORDER BY k.box_id, k.t_ms, k.x, k.y, k.w, k.h)::text FROM box_keyframes k WHERE k.box_id IN (SELECT id FROM b)),
      (SELECT jsonb_agg(to_jsonb(line) - ARRAY['emphasis', 'line_keys'] ORDER BY line.id)::text FROM caption_styles line WHERE line.clip_id = ${clipId}),
      (SELECT jsonb_agg(to_jsonb(line) ORDER BY line.id)::text FROM text_overlays line WHERE line.clip_id = ${clipId}),
      (SELECT jsonb_agg(to_jsonb(line) ORDER BY line.id)::text FROM audio_tracks line WHERE line.clip_id = ${clipId}),
      (SELECT jsonb_agg(to_jsonb(line) ORDER BY line.id)::text FROM transitions line WHERE line.clip_id = ${clipId}),
      (SELECT jsonb_agg(to_jsonb(line) - 'created_at' ORDER BY line.id)::text FROM overlays line WHERE line.clip_id = ${clipId})
    )) AS v`
  return r.v
}
