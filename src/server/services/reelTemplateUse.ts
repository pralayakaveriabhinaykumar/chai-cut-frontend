import { randomUUID } from 'node:crypto'
import sql from '@/lib/db'
import { captionCredits, creditsMode } from '@/lib/credits'
import { fillTemplate, type FilledClip } from '@/lib/shared/reelTemplate/fill'
import { backToVideo, partOf, partOnFrames, toSource } from '@/lib/shared/reelTemplate/source'
import { musicTempo, nearestTempo } from '@/lib/shared/reelTemplate/tempo'
import type { ReelTemplate } from '@/lib/shared/reelTemplate/template'
import type { CheckNote } from '@/lib/shared/reelTemplate/types'
import { createClip, deleteClips, saveClip } from './clips'
import { getReel, needOn, notReady, problem, UUID } from './reelTemplates'
import { importSound, listSounds } from './soundLibrary'
import { queueRetranscribe } from './transcribe'

// ── "Use template" (spec 014): a read template on the person's own video(s) -> a normal clip ─────────────
// Each video is first looked at by the worker (read_template_video: its frame rate, picture changes and faces), once.
// A talking template also needs the words: with none, the clip's captions are made first, at their normal price.
// Waiting for those makes a use a row (template_uses); the page asks how it is going, and the first ask that finds
// everything ready makes the clip. Closing the page loses nothing: the next ask makes it.

const MAX_VIDEOS = 5
/** A maker that has said nothing for this long is gone (a deploy): the next ask goes on */
const MAKER_GONE = '2 minutes'

type Part = { from_ms: number; to_ms: number }
type Picked = { video_id: string } & Part
export interface TemplateUse { status: 'waiting' | 'making' | 'ready' | 'failed'; clip_id: string | null; notes: CheckNote[]; error: string | null }
interface UseRow extends TemplateUse { id: string; template_id: string; videos: Picked[]; song_id: string | null; caption_job: string | null }
type SongIn = (userId: string, songId: string) => Promise<{ storage_path: string }>

let tableReady: Promise<unknown> | null = null
const ensureUses = () => (tableReady ??= sql`
  CREATE TABLE IF NOT EXISTS template_uses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    template_id uuid NOT NULL REFERENCES reel_templates(id) ON DELETE CASCADE,
    videos jsonb NOT NULL,
    song_id text,
    clip_id uuid REFERENCES clips(id) ON DELETE SET NULL,
    caption_job uuid,
    status text CHECK (status IN ('waiting', 'making', 'ready', 'failed')) NOT NULL DEFAULT 'waiting',
    notes jsonb NOT NULL DEFAULT '[]'::jsonb,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`.catch(e => { tableReady = null; throw e }))

/** Our songs nearest the template's tempo, long enough for it first. One whose tempo was never measured is not offered */
async function near(t: ReelTemplate, n: number) {
  const songs = (await listSounds()).filter(s => s.kind === 'music').flatMap(s => { const m = musicTempo(s.id); return m ? [{ id: s.id, name: s.name, seconds: s.seconds, tempo: m.tempo }] : [] })
  const long = songs.filter(s => s.seconds * 1000 >= t.duration_ms)
  const first = t.music.tempo > 0 ? nearestTempo(t.music.tempo, long) : long
  return [...first, ...songs.filter(s => !first.includes(s))].slice(0, n)
}
async function readyTemplate(userId: string, id: string): Promise<ReelTemplate> {
  const reel = await getReel(userId, id)
  if (!reel.template) throw problem(reel.error ?? 'This reel is still being read. Please wait a moment.', 409)
  return reel.template
}
export async function songsFor(userId: string, templateId: string) {
  return near(await readyTemplate(userId, templateId), 3)
}

const wordsIn = (videoId: string, p: Part) => sql<{ start_ms: number; end_ms: number; text: string }[]>`
  SELECT w.start_ms, w.end_ms, w.word AS text FROM transcript_words w
  WHERE w.transcript_id = (SELECT t.id FROM transcripts t WHERE t.video_id = ${videoId} AND EXISTS (SELECT 1 FROM transcript_words x WHERE x.transcript_id = t.id) ORDER BY t.created_at DESC LIMIT 1)
    AND w.start_ms >= ${p.from_ms} AND w.start_ms < ${p.to_ms} ORDER BY w.start_ms`
const goodOf = async (videoId: string) => {
  const [row] = await sql<{ moments: unknown }[]>`SELECT moments FROM video_moments WHERE video_id = ${videoId}`.catch(() => [])
  const all = Array.isArray(row?.moments) ? row.moments as { start_ms?: unknown; end_ms?: unknown; score?: unknown }[] : []
  return all.flatMap(m => { const a = Number(m?.start_ms), b = Number(m?.end_ms); return b > a ? [{ start_ms: a, end_ms: b, score: Number(m.score) || 0 }] : [] })
}

/** Starts using a template on 1 to 5 of the person's videos. song_id: left out = the nearest song for a music template; null = none */
export async function useReel(userId: string, templateId: string, body: { video_ids?: unknown; song_id?: unknown; pay?: unknown }): Promise<{ use_id: string }> {
  needOn()
  const t = await readyTemplate(userId, templateId)
  const ids = Array.isArray(body.video_ids) ? [...new Set(body.video_ids)] : []
  if (!ids.length || ids.length > MAX_VIDEOS || !ids.every((v): v is string => typeof v === 'string' && UUID.test(v))) throw problem(`Please pick 1 to ${MAX_VIDEOS} videos.`, 400)
  const rows = await sql<{ id: string; duration_ms: number | null; status: string }[]>`SELECT id, duration_ms, status FROM videos WHERE id = ANY(${ids}) AND user_id = ${userId}`
  if (rows.length !== ids.length) throw problem('Video not found', 404)
  if (rows.some(v => v.status !== 'ready' || !v.duration_ms)) throw problem('This video is still being prepared. Please try again in a moment.', 409)
  const songs = body.song_id === null || (body.song_id === undefined && t.kind === 'talking') ? [] : body.song_id === undefined ? await near(t, 1) : (await listSounds()).filter(s => s.kind === 'music' && s.id === body.song_id)
  if (body.song_id != null && !songs.length) throw problem('That song is not in the library.', 404)
  const { checkClipQuota } = await import('./quota')
  await checkClipQuota(userId)

  const picked: Picked[] = await Promise.all(ids.map(async id => ({ video_id: id, ...partOf(rows.find(v => v.id === id)!.duration_ms!, await goodOf(id)) })))
  const needsWords = t.kind === 'talking' && await noWords(picked)
  if (needsWords && creditsMode() === 'on' && body.pay !== true) {
    const price = captionCredits(picked[0].to_ms - picked[0].from_ms)
    throw problem(`This template needs your video's words. Reading them costs ${price} credits.`, 402, { code: 'captions_cost', credits: price })
  }
  try {
    await ensureUses()
    const made = await sql.begin(async tx => {
      // (pressed twice: the second waits, then gets the use the first one made)
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`template-use:${userId}`}))`
      const [same] = await tx<{ id: string }[]>`SELECT id FROM template_uses WHERE user_id = ${userId} AND template_id = ${templateId} AND status IN ('waiting', 'making')
        AND videos = ${tx.json(picked as never)} AND song_id IS NOT DISTINCT FROM ${songs[0]?.id ?? null} LIMIT 1`
      if (same) return { ...same, old: true }
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO template_uses (user_id, template_id, videos, song_id) VALUES (${userId}, ${templateId}, ${tx.json(picked as never)}, ${songs[0]?.id ?? null}) RETURNING id`
      return { ...row, old: false }
    })
    if (made.old) return { use_id: made.id }
    let clipId: string | null = null
    try {
      if (needsWords) {
        clipId = (await createClip(userId, { video_id: picked[0].video_id, start_ms: picked[0].from_ms, end_ms: picked[0].to_ms, layout: 'vertical', brand_kit: 'none' })).clip_id as string
        await sql`UPDATE template_uses SET clip_id = ${clipId}, caption_job = ${await queueRetranscribe(userId, clipId, 'unknown') ?? null} WHERE id = ${made.id}`
      }
      for (const p of picked) await askToRead(userId, p)
    } catch (e) {
      await sql`DELETE FROM template_uses WHERE id = ${made.id}`
      if (clipId) await deleteClips(userId, [clipId]).catch(() => {})
      throw e
    }
    return { use_id: made.id }
  } catch (e) { return notReady(e) }
}

/** No words in any of the parts, and the first one was never read (a video read in full with none has no speech) */
async function noWords(picked: Picked[]): Promise<boolean> {
  for (const p of picked) if ((await wordsIn(p.video_id, p)).length) return false
  const [whole] = await sql`SELECT 1 FROM transcripts WHERE video_id = ${picked[0].video_id} AND whole_video = true LIMIT 1`
  return !whole
}

/** The worker looks at this part of the video, unless it has or is about to; one that failed is tried again */
async function askToRead(userId: string, p: Picked) {
  await sql.begin(async tx => {
    const [ask] = await tx`
      INSERT INTO video_reads AS r (video_id, from_ms, to_ms) VALUES (${p.video_id}, ${p.from_ms}, ${p.to_ms})
      ON CONFLICT (video_id, from_ms, to_ms) DO UPDATE SET status = 'queued', error = NULL, tries = 0 WHERE r.status = 'failed'
        -- (or its job ended without a word: a worker stopped for good)
        OR (r.status <> 'ready' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.type = 'read_template_video' AND j.status IN ('queued', 'processing')
          AND j.payload->>'video_id' = r.video_id::text AND j.payload->>'from_ms' = r.from_ms::text)) RETURNING 1`
    if (ask) await tx`INSERT INTO jobs (type, payload, status) VALUES ('read_template_video', ${tx.json({ ...p, user_id: userId })}, 'queued')`
  })
}

/** How a use is going; makes the clip when everything it waited for is there */
export async function getUse(userId: string, useId: string, songIn: SongIn = importSound): Promise<TemplateUse> {
  needOn()
  const load = async () => (UUID.test(useId) ? (await sql<UseRow[]>`
    SELECT id, template_id, videos, song_id, clip_id, caption_job, status, notes, error FROM template_uses WHERE id = ${useId} AND user_id = ${userId}`.catch(notReady))[0] : undefined)
  const shown = ({ status, clip_id, notes, error }: UseRow): TemplateUse => ({ status, clip_id: status === 'ready' ? clip_id : null, notes, error })
  const use = await load()
  if (!use) throw problem('Not found', 404)
  if (use.status === 'ready' || use.status === 'failed') return shown(use)
  if (await stillWaiting(use)) return shown(use)
  const [mine] = await sql`
    UPDATE template_uses SET status = 'making', updated_at = now() WHERE id = ${useId}
      AND (status = 'waiting' OR (status = 'making' AND updated_at < now() - ${MAKER_GONE}::interval)) RETURNING 1`
  if (mine) {
    try {
      const { clip_id, notes } = await make(userId, use, songIn)
      await sql`UPDATE template_uses SET status = 'ready', clip_id = ${clip_id}, notes = ${sql.json(notes as never)}, updated_at = now() WHERE id = ${useId}`
    } catch (e) {
      const known = (e as { status?: number }).status
      if (!known || known >= 500) console.error('[template] the clip could not be made:', e)
      await sql`UPDATE template_uses SET status = 'failed', updated_at = now(), error = ${known && known < 500 ? (e as Error).message : 'We could not make your clip. Please try again.'} WHERE id = ${useId}`
      const [half] = await sql<{ clip_id: string | null }[]>`SELECT clip_id FROM template_uses WHERE id = ${useId}`
      if (half?.clip_id) await deleteClips(userId, [half.clip_id]).catch(() => {})
    }
  }
  return shown((await load())!)
}

type Read = { video_id: string; status: string; fps: number; width: number; height: number; cuts: number[]; faces: { t_ms: number; x: number; y: number; w: number; h: number }[]; job: string | null }
const readsOf = (use: UseRow) => sql<Read[]>`
  SELECT r.video_id, r.status, r.fps, r.width, r.height, r.cuts, r.faces,
    (SELECT j.status FROM jobs j WHERE j.type = 'read_template_video' AND j.payload->>'video_id' = r.video_id::text AND j.payload->>'from_ms' = r.from_ms::text ORDER BY j.created_at DESC LIMIT 1) AS job
  FROM video_reads r WHERE (r.video_id, r.from_ms, r.to_ms) IN (SELECT (v->>'video_id')::uuid, (v->>'from_ms')::int, (v->>'to_ms')::int FROM jsonb_array_elements(${sql.json(use.videos as never)}) v)`

async function stillWaiting(use: UseRow): Promise<boolean> {
  if ((await readsOf(use)).some(r => (r.status === 'queued' || r.status === 'reading') && r.job !== 'failed')) return true
  if (!use.caption_job) return false
  const [job] = await sql<{ status: string }[]>`SELECT status FROM jobs WHERE id = ${use.caption_job}`
  return job?.status === 'queued' || job?.status === 'processing'
}

async function make(userId: string, use: UseRow, songIn: SongIn): Promise<{ clip_id: string; notes: CheckNote[] }> {
  const t = await readyTemplate(userId, use.template_id)
  const there = await sql<{ id: string; duration_ms: number; picture_box: { x: number; y: number; w: number; h: number } | null }[]>`
    SELECT id, duration_ms, picture_box FROM videos WHERE id = ANY(${use.videos.map(v => v.video_id)}) AND user_id = ${userId}`
  if (!there.length) throw problem(use.videos.length > 1 ? 'The videos you picked were deleted. Please pick others.' : 'The video you picked was deleted. Please pick another one.', 410)
  if (use.caption_job) {
    const [job] = await sql<{ status: string }[]>`SELECT status FROM jobs WHERE id = ${use.caption_job}`
    if (job?.status === 'failed') throw problem("Your video's words could not be read. You were not charged for them. Please try again.", 422)
  }
  const reads = (await readsOf(use)).filter(r => r.status === 'ready')
  const read = (id: string) => reads.find(r => r.video_id === id)!
  // (from a frame of the video, now its frame rate is known: the export would show every part a frame off otherwise)
  const parts = use.videos.filter(v => there.some(x => x.id === v.video_id) && read(v.video_id)).map(p => ({ ...p, ...partOnFrames(p, read(p.video_id).fps) }))
  if (!parts.length) throw problem('Your video could not be read. Please try again, or pick another one.', 422)
  const videos = await Promise.all(parts.map(async p => {
    const v = there.find(x => x.id === p.video_id)!
    const s = toSource({ id: v.id, duration_ms: v.duration_ms }, read(p.video_id), [...await wordsIn(p.video_id, p)], await goodOf(p.video_id), p)
    return v.picture_box ? { ...s, picture_box: v.picture_box } : s
  }))
  const music = use.song_id ? { storage_path: (await songIn(userId, use.song_id)).storage_path, beats: musicTempo(use.song_id)?.beats } : undefined
  // On the frames of the clip's own video, as the export counts them (talking may pick another than the first)
  const fill = (fps: number) => fillTemplate({ template: t, videos, fps, music, newId: randomUUID })
  let fps = read(parts[0].video_id).fps, filled: FilledClip | null = fill(fps)
  if (filled && read(filled.video_id).fps !== fps) { const own = filled.video_id; fps = read(own).fps; const again = fill(fps); filled = again?.video_id === own ? again : filled }
  if (!filled) throw problem('This video is too short for this template.', 422)
  const done = backToVideo(filled, parts), own = parts.find(p => p.video_id === done.video_id)!

  // The clip its captions were made on, when it is on the right video; else a new one
  const [has] = use.clip_id ? await sql<{ id: string; video_id: string }[]>`SELECT id, video_id FROM clips WHERE id = ${use.clip_id}` : []
  let clipId = has?.video_id === own.video_id ? has.id : null
  if (!clipId) {
    clipId = (await createClip(userId, { video_id: own.video_id, start_ms: own.from_ms, end_ms: own.to_ms, layout: 'vertical', brand_kit: 'none' })).clip_id as string
    await sql`UPDATE template_uses SET clip_id = ${clipId} WHERE id = ${use.id}`
    if (has) await deleteClips(userId, [has.id]).catch(() => {})
  }
  await saveClip(userId, clipId, { ...done.save, range: [own.from_ms, own.to_ms] } as unknown as Parameters<typeof saveClip>[2])
  return { clip_id: clipId, notes: done.notes }
}
