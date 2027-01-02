import { hooksOn } from '@/server/services/hooks'
import { cleanSoundOn, getCleanSound } from '@/server/services/cleanSound'
import type { z } from 'zod'
import sql from '@/lib/db'
import { cleanBrandOn } from '@/lib/shared/brandOn'
import { colourGradeOn, videoEnhanceOn } from '@/server/services/look'
import { withEnd } from '@/modules/editor/savedLayers'
import { openClip, type ClipRow } from '@/server/services/clipEdit'
import { clipVersion } from '@/server/services/clipVersion'
import { saveClip } from '@/server/services/clips'
import type { ClipEdit, SaveEditBody } from './contract'
import { PLAY_SECONDS, sign } from './clips'

export const notFound = () => Object.assign(new Error('Clip not found'), { status: 404, code: 'not_found' })
export const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const mine = async (userId: string, clipId: string) => {
  const [clip] = await sql<ClipRow[]>`
    SELECT c.*, v.storage_path, v.status AS video_status, v.title AS video_title, v.duration_ms AS video_duration_ms,
      to_jsonb(v)->>'proxy_path' AS proxy_path, to_jsonb(v)->'picture_box' AS picture_box
    FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId} AND v.user_id = ${userId}`
  if (!clip) throw notFound()
  return clip
}

/** A clip for the phone's editor: its rows as they are (the app sends back what it doesn't know, untouched), and its version */
export async function readEdit(userId: string, clipId: string): Promise<z.infer<typeof ClipEdit>> {
  if (!ID.test(clipId)) throw notFound()
  for (let i = 0; ; i++) {
    // (the version first: a change landing after it makes the save ask, never the other way round)
    const version = await clipVersion(clipId)
    const clip = await mine(userId, clipId)
    const o = await openClip(userId, clip)
    // (changed while it was read, or old rows put right by opening it: read again, so the version is of what is sent)
    if (await clipVersion(clipId) !== version && i < 3) continue
    const ids = [...new Set([
      ...o.segments.flatMap(s => [...(s.crop_boxes ?? []), ...(s.frame?.items ?? [])].map((b: { source_video_id?: string }) => b?.source_video_id)),
      ...o.overlays.map(x => x.source_video_id),
    ].filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x) && x !== clip.video_id))]
    const others = ids.length ? await sql<{ id: string; title: string | null; duration_ms: number | null; key: string | null }[]>`
      SELECT id, title, duration_ms, COALESCE(to_jsonb(v)->>'proxy_path', storage_path) AS key FROM videos v
      WHERE id = ANY(${ids}) AND user_id = ${userId}` : []
    const media = Object.fromEntries(await Promise.all(others.map(async v =>
      [v.id, { url: v.key ? await sign(v.key, PLAY_SECONDS) : null, durationMs: v.duration_ms, title: v.title }] as const)))
    return {
      version,
      clip: {
        id: clip.id, videoId: clip.video_id, title: clip.title ?? null, videoTitle: clip.video_title ?? null, status: clip.status,
        range: [clip.start_ms, clip.end_ms], madeRange: [clip.original_start_ms ?? clip.start_ms, clip.original_end_ms ?? clip.end_ms],
        videoMs: clip.video_duration_ms ?? null, pictureBox: clip.picture_box ?? null, trims: clip.trim_ranges ?? [], layers: clip.layers ?? null,
        brand: (cleanBrandOn(clip.brand) ?? null) as never, look: clip.look ?? null, subedit: clip.subedit ?? null, removeFillers: clip.remove_fillers === true,
        originalSound: { volume: clip.original_volume == null ? 1 : Number(clip.original_volume), muted: clip.original_muted === true },
      },
      videoUrl: o.signedUrl || null, media, musicUrls: o.initialMusicUrls as Record<string, string>,
      words: o.words as never, captionsPending: o.pendingJob, captionStyle: (o.captionStyles[0] ?? null) as never,
      segments: o.segments, textOverlays: o.textOverlays as never, audioTracks: o.audioTracks as never, transitions: o.transitions as never, overlays: o.overlays as never,
      tools: { enhance: videoEnhanceOn(), colour: colourGradeOn(), hook: hooksOn() }, cleanSound: cleanSoundOn() ? await getCleanSound(userId, clipId) : null,
    }
  }
}

/** The stored files a clip's rows name: a `…_path` with a folder in it, and a graphic's pictures (`r2`) */
function files(x: unknown, out: string[] = []): string[] {
  if (Array.isArray(x)) for (const v of x) files(v, out)
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (typeof v === 'string') { if ((/_path$/.test(k) && v.includes('/')) || k === 'r2') out.push(v) } else files(v, out) }
  return out
}
/**
 * Opening a clip signs links to the files it names: a new one must be the person's own, one of their clips' or Pro edits', or
 * of a brand kit they use. `known`: refuses only what is known to be someone else's (the website's editor also uses files of
 * ours, and a save wrongly refused loses work).
 */
export async function onlyTheirFiles(userId: string, clipId: string, edit: unknown, known = false) {
  const up = (p: string) => p.split('/').some(x => !x || x === '.' || x === '..'), own = new RegExp(`^[a-z_-]+/${userId}/`)
  // (the platforms' icons on templates are ours, the same for everyone)
  let other = files(edit).filter(p => !/^templates\/icons\/[a-z]+-v\d+\.png$/.test(p) && (!own.test(p) || up(p)))
  if (!other.length) return
  const has = new Set(files(await readEdit(userId, clipId)))
  other = other.filter(p => !has.has(p))
  // (taken out, saved, and put back with Undo: a picture drawn for a clip of theirs, a shared kit's logo)
  const ids = [...new Set(other.map(p => p.split('/')[1]?.toLowerCase()).filter(x => ID.test(x ?? '')))]
  // (a folder is named after a person, or a clip, video or Pro edit of theirs: clips/<clip>/output.mp4, device/<video>/…)
  const owners = new Map(ids.length ? (await sql<{ k: string; owner: string }[]>`
    SELECT c.id::text AS k, v.user_id AS owner FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ANY(${ids})
    UNION ALL SELECT id::text, user_id FROM videos WHERE id = ANY(${ids})
    UNION ALL SELECT id::text, user_id FROM pro_edit_jobs WHERE id = ANY(${ids})
    UNION ALL SELECT id::text, id FROM users WHERE id = ANY(${ids})`).map(r => [r.k, r.owner]) : [])
  const owner = (p: string) => owners.get(p.split('/')[1]?.toLowerCase() ?? '')
  other = other.filter(p => up(p) || owner(p) !== userId || !/^(graphics|pro_edits|clips)\//.test(p))
  if (other.some(p => p.startsWith('brand/') && !up(p))) {
    const { listBrandKits } = await import('@/server/services/brandKits')
    const logos = new Set((await listBrandKits(userId)).kits.flatMap(k => [k.data.logo.path, k.data.logo.source?.path]))
    other = other.filter(p => up(p) || !logos.has(p))
  }
  // (a shared kit's logo stays on a clip when its owner changes it or stops sharing: only who used the kit knows its random name)
  if (known) other = other.filter(p => up(p) || (!p.startsWith('brand/') && (owner(p) ?? userId) !== userId))
  if (other.length) throw Object.assign(new Error('A file in this clip isn’t yours. Add it again.'), { status: 400, code: 'bad_request' })
}

/** Saves the phone's edit, only over the version it was made from */
export async function saveEdit(userId: string, clipId: string, b: z.infer<typeof SaveEditBody>): Promise<{ version: string }> {
  if (!ID.test(clipId)) throw notFound()
  await mine(userId, clipId)
  const { base, keyWords, ...edit } = b
  await onlyTheirFiles(userId, clipId, edit)
  // (the key words are also picked by an export or on the website, which is no new version: the stored ones stay, unless changed here)
  const captionStyle: Record<string, unknown> = { ...edit.captionStyle }
  if (!keyWords) { delete captionStyle.emphasis; delete captionStyle.line_keys }
  // (any save from an editor: opened, and newer than its last export)
  const layers = { ...withEnd(edit.layers ?? null, edit.segments as { end_ms: number }[]), opened: true, editedSinceExport: true }
  const saved = await saveClip(userId, clipId, { ...edit, captionStyle, layers, filters: { brightness: 100, contrast: 100, saturation: 100 } } as never, base)
  return { version: saved.version! }
}
