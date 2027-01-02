/**
 * The editor's AI B-rolls ▸ Get B-rolls (user, 2026-12-14): the same picking Make my clips does
 * (brollPick.ts — shared word for word with the worker), run on the clip as it is in the editor, and
 * shown as suggestions with the words each was picked for. Free (user, 2026-12-14), one ask per user
 * every GAP_MS. Every B-roll goes in full screen: a stock video on the B-roll lane, a Commons photo
 * as a full-frame photo cropped to the reel here (importReelPhoto; a photo overlay is stretched to its box).
 */
import sharp from 'sharp'
import { GetObjectCommand, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { aiProvider, withGeminiUsage } from '@/lib/gemini'
import { pickBrollMoments, searchCandidates, chooseAndVerify, commonsPhotoById, unsplashPhotoById, reportPhotoUse, photoKey, COMMONS_HEADERS, type StockCandidate, type BrollLevel } from './brollPick'
import type { FinderWord } from './clipFinder'
import { limits } from '@/server/limits'
import { mustBeOn } from '@/server/switches'

/** One suggestion: where (timeline ms), what is said there, what was searched, every candidate, and the AI's pick (null: none fits) */
export interface AiBrollSuggestion {
  start_ms: number; end_ms: number
  said: string
  queries: string[]
  photo?: string
  alts: StockCandidate[]
  at: number | null
  /** Where the pick's subject is (0 left … 1 right): its vertical slice goes there (2026-12-15) */
  focus_x?: number | null
}

/** One Get B-rolls per user this often (it's free; each ask is two Gemini calls) */
export const GAP_MS = 20_000

// (`expose`: the editor shows the message, a 503 one too)
const fail = (message: string, status: number) => Object.assign(new Error(message), { status, expose: true })

/**
 * The clip's B-roll suggestions. `words`: the clip's words where they are heard on the editor's
 * timeline (start_ms = clip start + timeline ms), so the answer's times are the timeline's, whatever
 * was cut or put in between; `startMs`/`endMs`: the timeline's ends on the same scale.
 */
export async function suggestBrolls(userId: string, clipId: string, words: FinderWord[], startMs: number, endMs: number,
  /** How much B-roll: the AI B-rolls slider, 1 Minimal … 5 Max (brollPick.ts) */
  level: BrollLevel = 3,
  /** The phone app: nothing from Pixabay or Pexels */
  noStock = false): Promise<AiBrollSuggestion[]> {
  const [clip] = await sql`SELECT c.video_id, v.user_id FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
  if (!clip) throw fail('Clip not found', 404)
  if (clip.user_id !== userId) throw fail('Forbidden', 403)
  await mustBeOn('brolls')
  if (!aiProvider()) throw fail('AI is not set up on this server', 503)
  if (!noStock && !process.env.PIXABAY_API_KEY && !process.env.PEXELS_API_KEY) throw fail('Stock footage is not set up on this server', 503)
  const wait = await limits.wait('brolls', userId, { max: 1, windowMs: GAP_MS })
  if (wait) throw fail(`Please wait ${Math.ceil(wait / 1000)} s before asking again`, 429)

  // What it cost (admin Costs: "B-roll"); recording never fails the answer
  const onUsage = (u: { model: string; inputTokens: number; outputTokens: number; via?: 'key' | 'vertex' }) => {
    import('./aiUsage').then(m => m.recordAiUsage({ userId, videoId: clip.video_id as string, purpose: 'broll', ...u }))
      .catch(e => console.warn('[ai-usage] not recorded:', e instanceof Error ? e.message : e))
  }
  return withGeminiUsage(onUsage, async () => {
    const moments = await pickBrollMoments(words, startMs, endMs, undefined, level)
    const searched = await Promise.all(moments.map(async m => ({ ...m, candidates: await searchCandidates(m.queries, { ...m, noStock }) })))
    const found = searched.filter(m => m.candidates.length)
    // graded, the best checked (a video watched, a look-alike swapped for its backup), placed with the speaker
    // on screen most of the clip, one too close moved later within its words (2026-12-15)
    const outcomes = found.length ? await chooseAndVerify(found, endMs - startMs, undefined, level) : []
    return searched.map(m => {
      const o = outcomes[found.indexOf(m)]
      const placed = o && o.pick !== null ? o : null
      return {
        start_ms: placed?.start_ms ?? m.start_ms, end_ms: placed?.end_ms ?? m.end_ms, said: m.said, queries: m.queries, ...(m.photo ? { photo: m.photo } : {}),
        alts: m.candidates, at: placed ? placed.pick : null, ...(placed ? { focus_x: placed.focus_x } : {}),
      }
    })
  })
}

/**
 * A photo cut to fill the reel (1080 × 1920): on its subject when `focusX` says where it is (0 left … 1
 * right, Gemini's — 2026-12-15, as the worker's reelPhoto), else its middle
 */
export async function reelCut(body: Buffer, focusX: number | null = null): Promise<Buffer> {
  if (focusX == null || !Number.isFinite(focusX)) return sharp(body).rotate().resize(1080, 1920, { fit: 'cover', position: 'centre' }).jpeg({ quality: 86 }).toBuffer()
  const { data, info } = await sharp(body).rotate().toBuffer({ resolveWithObject: true })
  const k = Math.max(1080 / info.width, 1920 / info.height)
  const w = Math.max(1080, Math.ceil(info.width * k)), h = Math.max(1920, Math.ceil(info.height * k))
  const fx = Math.max(0, Math.min(1, focusX))
  const left = Math.max(0, Math.min(w - 1080, Math.round(w * fx - 540))), top = Math.round((h - 1920) / 2)
  return sharp(data).resize(w, h).extract({ left, top, width: 1080, height: 1920 }).jpeg({ quality: 86 }).toBuffer()
}

/** Biggest photo file read for the crop */
const PHOTO_MAX_BYTES = 25 * 1024 * 1024

/**
 * A Commons or Unsplash photo saved to the user's photos cropped to fill the reel (1080 × 1920, its
 * middle; Unsplash's comes already cut to it), once per photo, under the name the worker gives it
 * (brollPick.ts photoKey: one copy for both). The picture and its credit are read from Commons or
 * Unsplash by its id — never from what the browser sent. A new Unsplash copy is reported to Unsplash.
 */
export async function importReelPhoto(userId: string, ref: string, focusX: number | null = null): Promise<{ storage_path: string; preview_url: string; credit?: string }> {
  const wiki = /^wikimedia:(\d{1,12})$/.exec(ref)
  const unsplash = /^unsplash:([A-Za-z0-9_-]{1,32})$/.exec(ref)
  if (!wiki && !unsplash) throw fail('Unknown photo', 400)
  const c = wiki ? await commonsPhotoById(wiki[1]) : await unsplashPhotoById(unsplash![1])
  if (!c) throw fail(wiki ? 'That photo can’t be found on Wikimedia Commons any more' : 'That photo can’t be found on Unsplash any more', 404)
  const key = photoKey(userId, c)
  const sign = () => getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 60 * 60 })
  const saved = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: key })).then(() => true, () => false)
  if (saved) return { storage_path: key, preview_url: await sign(), ...(c.credit ? { credit: c.credit } : {}) }

  // The original file when it isn't too big (sharper once cropped), else the 1280 px copy
  const read = async (url: string) => {
    const host = new URL(url).hostname
    if (unsplash ? host !== 'images.unsplash.com' : !/^(upload|thumb)\.wikimedia\.org$/.test(host)) throw fail(unsplash ? 'Not an Unsplash picture' : 'Not a Wikimedia Commons picture', 400)
    const res = await fetch(url, { headers: COMMONS_HEADERS, signal: AbortSignal.timeout(60_000) })
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) throw fail('Could not download that photo', 502)
    const body = Buffer.from(await res.arrayBuffer())
    if (body.length > PHOTO_MAX_BYTES) throw fail('That photo is too large', 400)
    return body
  }
  const original = c.full ? await read(c.full).catch(() => null) : null
  const body = original ?? await read(c.url)
  const reel = await reelCut(body, focusX)
  await r2.send(new PutObjectCommand({
    Bucket: R2_BUCKET, Key: key, Body: reel, ContentType: 'image/jpeg',
    // The credit stays with the saved file (plain letters only in a file's notes, so it is encoded)
    Metadata: { source: unsplash ? 'unsplash' : 'wikimedia-commons', page: encodeURI(c.page ?? '').slice(0, 500), credit: encodeURIComponent(c.credit ?? '').slice(0, 900) },
  }))
  await reportPhotoUse(c)
  return { storage_path: key, preview_url: await sign(), ...(c.credit ? { credit: c.credit } : {}) }
}
