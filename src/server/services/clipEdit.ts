import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { TranscriptWord, CaptionStyle, TextOverlay, AudioTrack, Transition, Overlay } from '@chai-cut/shared'
import type { AiMade } from '@/app/editor/[clipId]/EditorShell'
import sql from '@/lib/db'
import { brandCaptionWords } from '@/lib/brandWords'
import { r2, R2_BUCKET } from '@/lib/r2'
import { cleanBrandOn } from '@/lib/shared/brandOn'
import { repeatedVideoMs } from '@/modules/editor/duplicate'
import { endSaved } from '@/modules/editor/savedLayers'
import { withSavedStyle } from '@/modules/editor/textStyle'
import { transcriptWindow } from '@/modules/editor/transcriptWindow'

/** A clip as the editor opens it: one way for the website's page and the phone app (plan 5.2) */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ClipRow = Record<string, any> & { id: string; video_id: string; start_ms: number; end_ms: number }

/** The clip's words, from the newest transcript that has any: only the stretch this clip can reach, not the whole video's (F2 bug 8), as the brand writes them (brand kit Phase 5: its spellings, its hidden words) */
export async function clipWords(userId: string, clip: ClipRow): Promise<TranscriptWord[]> {
  const span = transcriptWindow(clip as unknown as Parameters<typeof transcriptWindow>[0])
  const { brandWordsFor } = await import('@/server/services/brandKits')
  const [rows, brand] = await Promise.all([sql`
    SELECT tw.* FROM transcript_words tw
    WHERE tw.transcript_id = (
      SELECT t.id FROM transcripts t
      WHERE t.video_id = ${clip.video_id}
        AND EXISTS (SELECT 1 FROM transcript_words WHERE transcript_id = t.id)
      ORDER BY t.created_at DESC LIMIT 1
    )
      AND tw.start_ms < ${span.to} AND tw.end_ms > ${span.from}
    ORDER BY tw.start_ms`, brandWordsFor(userId, clip.id)])
  return brandCaptionWords([...rows] as unknown as TranscriptWord[], brand)
}

/** What an editor shows of a clip: its rows, the words it can reach and signed links to its files. `clip`: its row with the video's storage_path and proxy_path */
export async function openClip(userId: string, clip: ClipRow, { initialLayout = 'vertical', copyRange = false, made = false }: { initialLayout?: string; copyRange?: boolean; made?: boolean } = {}) {
  const clipId = clip.id
  // Fire all independent queries in parallel — one round-trip after the clip fetch
  const [
    signedUrl,
    words,
    segmentsRaw,
    captionStylesRaw,
    textOverlaysRaw,
    audioTracksRaw,
    transitionsRaw,
    overlaysRaw,
  ] = await Promise.all([
    // The editor plays the video's editing copy when it has one (the worker's jobs/proxy.ts:
    // keyframes every half second, so dragging through it is quick); the export uses the original
    clip.storage_path
      ? getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: (copyRange ? null : clip.proxy_path) || clip.storage_path }), { expiresIn: 43200 })
      : Promise.resolve(''),
    clipWords(userId, clip),
    sql`
      SELECT s.*, COALESCE(
        json_agg(
          jsonb_build_object(
            'id', cb.id, 'segment_id', cb.segment_id, 'slot_index', cb.slot_index,
            'source_video_id', cb.source_video_id, 'source_offset_ms', cb.source_offset_ms,
            'image_path', cb.image_path, 'image_motion', cb.image_motion,
            'volume', cb.volume, 'muted', cb.muted, 'hidden', (to_jsonb(cb)->>'hidden')::boolean,
            'mirror', (to_jsonb(cb)->>'mirror')::boolean, 'turn', (to_jsonb(cb)->>'turn')::int,
            -- (a pro edit's full-screen / split graphic in this slot, as data: editable — lib/shared/graphics.ts)
            'graphic', to_jsonb(cb)->'graphic',
            'box_keyframes', COALESCE(
              (SELECT json_agg(bk.* ORDER BY bk.t_ms) FROM box_keyframes bk WHERE bk.box_id = cb.id),
              '[]'
            )
          ) ORDER BY cb.slot_index
        ) FILTER (WHERE cb.id IS NOT NULL),
        '[]'
      ) AS crop_boxes
      FROM segments s
      LEFT JOIN crop_boxes cb ON cb.segment_id = s.id
      WHERE s.clip_id = ${clipId}
      GROUP BY s.id
      ORDER BY s.sort_order
    `,
    sql`SELECT * FROM caption_styles WHERE clip_id = ${clipId}`,
    sql`SELECT * FROM text_overlays WHERE clip_id = ${clipId}`,
    sql`SELECT * FROM audio_tracks WHERE clip_id = ${clipId}`,
    sql`SELECT * FROM transitions WHERE clip_id = ${clipId}`,
    sql`SELECT * FROM overlays WHERE clip_id = ${clipId} ORDER BY z_index`,
  ])

  // Only this clip's own captions are waited for: a whole-video reading (AI edit) can take many
  // minutes, and the clip's captions are made on their own, for just its stretch, when asked
  const [pendingJob] = await sql`
    SELECT 1 FROM jobs WHERE type = 'transcribe' AND payload->>'video_id' = ${clip.video_id}
      AND payload->>'clip_id' = ${clipId} AND status IN ('queued', 'processing') LIMIT 1`
  const captionStyles = captionStylesRaw as unknown as CaptionStyle[]
  // (each with its Text-tool look, saved as one field)
  const textOverlays = (textOverlaysRaw as unknown as TextOverlay[]).map(withSavedStyle)
  const audioTracks = audioTracksRaw as unknown as AudioTrack[]
  // Stored songs play from storage (they survive a reload); old name-only entries have none
  const { musicUrls } = await import('@/server/services/music')
  const initialMusicUrls = await musicUrls(audioTracks, userId)
  const transitions = transitionsRaw as unknown as Transition[]

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let segments: any[] = segmentsRaw as any[]

  // Heal segments with accidental absolute timestamps. Videos put in between make the clip longer
  // than its stretch of the video (modules/editor/inserts.ts): that time is the clip's too.
  // (never what an editor saved: its times are right however long the clip is)
  const insertedMs = segments
    .filter(s => s.video_offset_ms != null && !String(s.layout).startsWith('frame_')
      && s.crop_boxes?.[0]?.source_video_id && s.crop_boxes[0].source_video_id !== clip.video_id)
    .reduce((t, s) => t + Math.max(0, Number(s.end_ms) - Number(s.start_ms)), 0)
  // Parts played slower last longer on the timeline than their video (faster: shorter)
  const speedMs = segments
    .filter(s => !(s.crop_boxes?.[0]?.source_video_id && s.crop_boxes[0].source_video_id !== clip.video_id) && Number(s.speed) > 0 && Number(s.speed) !== 1)
    .reduce((t, s) => t + (Number(s.end_ms) - Number(s.start_ms)) * (1 - Number(s.speed)), 0)
  // Parts of the main video played again (Duplicate): the time they repeat is the clip's too
  const repeatedMs = repeatedVideoMs(segments
    .filter(s => s.video_offset_ms == null)
    .flatMap(s => {
      const box = (s.crop_boxes ?? []).find((b: { source_video_id?: string | null; image_path?: string | null }) => (!b.source_video_id || b.source_video_id === clip.video_id) && !b.image_path)
      return box ? [{ from: Number(box.source_offset_ms ?? 0), ms: (Number(s.end_ms) - Number(s.start_ms)) * (Number(s.speed) > 0 ? Number(s.speed) : 1) }] : []
    }))
  const clipDuration = clip.end_ms - clip.start_ms + insertedMs + Math.max(0, speedMs) + repeatedMs
  const healPromises: Promise<unknown>[] = []
  if (endSaved(clip.layers, segments) == null) for (const seg of segments) {
    if (seg.start_ms >= clipDuration || seg.end_ms > clipDuration) {
      const corrStart = Math.max(0, Math.min(seg.start_ms - clip.start_ms, clipDuration))
      const corrEnd = Math.max(corrStart + 1000, Math.min(seg.end_ms - clip.start_ms, clipDuration))
      healPromises.push(sql`UPDATE segments SET start_ms = ${corrStart}, end_ms = ${corrEnd} WHERE id = ${seg.id}`)
      seg.start_ms = corrStart
      seg.end_ms = corrEnd
    }
  }
  if (healPromises.length) await Promise.all(healPromises)

  if (segments.length === 0) {
    const first = await sql.begin(async tx => {
      await tx`SELECT 1 FROM clips WHERE id = ${clipId} FOR UPDATE`
      if ((await tx`SELECT 1 FROM segments WHERE clip_id = ${clipId} LIMIT 1`).length) return null
      const [newSeg] = await tx`
        INSERT INTO segments (clip_id, start_ms, end_ms, layout, sort_order)
        VALUES (${clipId}, 0, ${clip.end_ms - clip.start_ms}, ${initialLayout}, 0)
        RETURNING *
      `
      const [newBox] = await tx`
        INSERT INTO crop_boxes (segment_id, slot_index)
        VALUES (${newSeg.id}, 0)
        RETURNING *
      `
      return { ...newSeg, crop_boxes: [{ ...newBox, box_keyframes: [] }] }
    })
    // (opened twice at one moment, and the other one made it: read again)
    if (!first) return openClip(userId, clip, { initialLayout, copyRange, made })
    segments = [first]
  }

  // Frame photos (lane items, and slots saved before lanes existed): sign them so the preview can draw them
  const sign = (key: string) => getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 43200 }).catch(() => undefined)
  // Download link of the last export: a fresh one on every load. The link stored with the clip
  // expires after 7 days; the file path doesn't.
  const outputUrl = clip.status === 'done' && clip.output_storage_path ? (await sign(clip.output_storage_path)) ?? null : null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const signSegments = (list: any[]) => Promise.all(list.flatMap(seg => [
    ...(seg.crop_boxes ?? []).map(async (box: { image_path?: string | null; image_url?: string; graphic?: { spec?: Record<string, unknown> } | null }) => {
      if (box.image_path) box.image_url = await sign(box.image_path)
      // (a full-screen / split graphic's pictures — the world behind it — signed for the live preview, as overlays')
      if (box.graphic?.spec) for (const k of ['glass_image', 'bg_image']) {
        const pic = box.graphic.spec[k] as { r2?: string } | null | undefined
        if (pic && typeof pic === 'object' && pic.r2) box.graphic.spec[k] = { r2: pic.r2, url: await sign(pic.r2) }
      }
    }),
    ...((seg.frame as { items?: { image_path?: string | null; image_url?: string | null }[] } | null)?.items ?? []).map(async it => {
      if (it.image_path) it.image_url = (await sign(it.image_path)) ?? null
    }),
  ]))
  await signSegments(segments)

  // Sign overlay image URLs (fast local operation, run in parallel)
  const signOverlays = (list: Overlay[]): Promise<Overlay[]> => Promise.all(list.map(async ov => {
    // a pro edit's graphic (shown live from its scene: GraphicFrame): its pictures — the blurred frame behind a glass
    // card, the world behind a scene — signed for the preview (saved back without the link: lib/shared/graphics.ts)
    if (ov.graphic?.spec) {
      const spec = { ...ov.graphic.spec }
      for (const k of ['glass_image', 'bg_image'] as const) {
        const pic = spec[k]
        if (pic && typeof pic === 'object' && pic.r2) spec[k] = { r2: pic.r2, url: await sign(pic.r2) }
      }
      // (an object sticker's cut-out, Make my clips' graphics over the speaker: data.picture)
      const dataPic = (spec.data as { picture?: { r2?: string } | null } | undefined)?.picture
      if (dataPic && typeof dataPic === 'object' && dataPic.r2) spec.data = { ...spec.data, picture: { r2: dataPic.r2, url: await sign(dataPic.r2) } }
      ov = { ...ov, graphic: { ...ov.graphic, spec } }
    }
    if (ov.type === 'image' && ov.storage_path) {
      const preview_url = await getSignedUrl(
        r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: ov.storage_path }), { expiresIn: 43200 }
      ).catch(() => undefined)
      return { ...ov, preview_url }
    }
    return ov
  }))
  const overlays = await signOverlays(overlaysRaw as unknown as Overlay[])

  // A Make my clips clip as the AI made it, for Reset (the worker's clip_ai_made; none before it kept one,
  // or before the worker made the table). The desktop editor is the one with Reset
  const [madeRow] = clip.ai_edit_job_id && made
    ? await sql<{ made: AiMade }[]>`SELECT made FROM clip_ai_made WHERE clip_id = ${clipId}`.catch(() => [])
    : []
  let aiMade: AiMade | null = null
  if (madeRow?.made) {
    const m = madeRow.made
    await signSegments(m.segments)
    aiMade = {
      ...m, brand: cleanBrandOn(m.brand),
      overlays: await signOverlays(m.overlays),
      text_overlays: m.text_overlays.map(withSavedStyle),
    }
  }

  return { signedUrl, words, pendingJob: !!pendingJob, captionStyles, textOverlays, audioTracks, initialMusicUrls, transitions, segments, overlays, outputUrl, aiMade }
}
