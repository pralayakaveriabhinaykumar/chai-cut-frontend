import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { brandPalette, showHandle, type BrandKitData } from '@/lib/shared/brandKit'
import { captionCredits, creditsMode } from '@/lib/credits'
import { cleanChoice, designsDue, FRAME_STRIP, LANGS, MAX_DESIGNS, uploadPrefix, WHO, whoKey, type LangInfo, type PersonFrames, type ThumbBrand, type ThumbLang, type ThumbChoice, type ThumbPhoto, type ThumbPlan, type ThumbState } from '@/modules/thumbnail/types'

// ── Thumbnails of clips (clip board, editor Post tool) ────────────────────────
// The worker writes the words and cuts out the photos (shortcut-b jobs/thumbnail.ts → clip_thumbnails); the
// browser draws the covers from them (modules/thumbnail). Nothing runs until the button is pressed, and a
// clip that has its thumbnail gets the saved one back: a new AI call only on "Make again".

const MAX_CLIPS = 30
/** New thumbnails an account can make in 24 hours (no credits are charged yet: this keeps a script from running up the AI bill) */
const PER_DAY = 60
/** New titles in another language, a day (one small AI call each; not counted in PER_DAY: user, 2026-12-10) */
const RETITLES_PER_DAY = 100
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

type Stored = Omit<ThumbPhoto, 'url' | 'bg'> & { key: string; bg_key: string }
interface Row { clip_id: string; status: 'queued' | 'running' | 'done' | 'failed'; more: boolean; plan: ThumbPlan | null; photos: Stored[] | null; people?: Array<{ id: string; face_key: string; auto: boolean; share?: number | null; /** 'ok': their best cut-out is in; 'none': left out; null: being tried; none at all: before 2026-12-10 */ cut?: 'ok' | 'none' | null; strip?: { key: string; tile: number; cols: number; items: number[][] } }> | null; picks?: Record<string, { status: 'making' | 'done' | 'failed'; photos?: Stored[]; at?: string }> | null; choice: ThumbChoice | null; clip_start_ms: number | null; clip_end_ms: number | null; stopped: boolean; /** The clip's latest thumbnail job */ job_status: string | null; job: { titles?: unknown; lang?: unknown } | null }

const INDIC = /[ऀ-ൿ]/
const langOf = (v: unknown) => (LANGS.includes(v as ThumbLang) ? v as ThumbLang : null)
/**
 * Each clip's cover language: spoken in an Indian language (any caption word in its letters), and what its covers
 * are in (or would be made in: captions in English letters hybrid, else native; English speech English)
 */
async function langsOf(clips: Clip[]): Promise<Map<string, { indic: boolean; first: ThumbLang }>> {
  if (!clips.length) return new Map()
  const rows = await sql<{ id: string; cap: string | null; indic: boolean }[]>`
    SELECT c.id, (SELECT language FROM caption_styles WHERE clip_id = c.id LIMIT 1) AS cap,
      EXISTS (SELECT 1 FROM transcript_words w WHERE w.transcript_id = (SELECT id FROM transcripts WHERE video_id = c.video_id ORDER BY created_at DESC LIMIT 1)
        AND w.start_ms >= c.start_ms AND w.start_ms < c.end_ms AND w.word ~ '[ऀ-ൿ]') AS indic
    FROM clips c WHERE c.id = ANY(${clips.map(c => c.id)})`
  return new Map(rows.map(r => [r.id, { indic: r.indic, first: !r.indic ? 'english' : r.cap === 'roman' ? 'hybrid' : 'native' }]))
}
function langInfo(l: { indic: boolean; first: ThumbLang } | undefined, r: Row | undefined): LangInfo {
  const indic = l?.indic ?? false, p = r?.plan
  // (covers from before the choice: what their words are in)
  const now = langOf(p?.lang) ?? (p ? (INDIC.test(p.text.top + p.text.key + p.text.bottom) ? 'native' : indic ? 'hybrid' : 'english') : l?.first ?? 'english')
  const pending = r?.job?.titles === true && (r.job_status === 'queued' || r.job_status === 'processing') ? langOf(r.job.lang) : null
  return { indic, now, pending }
}

/** Covers being made again: the worker keeps the old ones whole in the plan till the first new one is there (shortcut-b
 *  jobs/thumbnail.ts Kept; user 2026-12-22), and they are shown meanwhile. Before the worker starts they are still the row's */
type Kept = Pick<Row, 'plan' | 'photos' | 'picks' | 'people' | 'choice' | 'clip_start_ms' | 'clip_end_ms'>
const keptIn = (r: Row) => (r.plan as (ThumbPlan & { prev?: Kept }) | null)?.prev
function shownRow(r: Row): Row & { remaking?: boolean } {
  const prev = keptIn(r), making = r.status !== 'failed' && !r.stopped
  if (prev && (r.status !== 'done' || !r.plan!.designs?.length)) return { ...r, ...prev, status: 'done', more: making, remaking: making }
  if (!prev && r.status !== 'done' && r.plan?.designs?.length && r.photos?.length) return { ...r, status: 'done', more: making, remaking: making }
  return r
}
/** A set of covers by its folder in storage (each Make thumbnail has its own) */
const setOf = (photos: Stored[] | null | undefined) => photos?.[0]?.key.split('/').at(-2) ?? ''

/** The cut-outs the painted covers were made from, kept by the worker for more covers with chosen people */
const artOf = (p: ThumbPlan | null) => (p as (ThumbPlan & { art?: { cuts?: Array<{ person: string }> } }) | null)?.art?.cuts ?? []
/** The designs' frames, and the painted covers, as links (the worker saves their keys); the worker's own notes stay here */
const signedPlan = async (stored: ThumbPlan): Promise<ThumbPlan> => {
  const { art: _, prev: __, ...p } = stored as ThumbPlan & { art?: unknown; prev?: unknown }
  return !p.designs?.length ? p : {
    ...p, designs: await Promise.all(p.designs.map(async d => {
      const { key, ...back } = d.back as typeof d.back & { key?: unknown }
      const { key: file, ...paint } = (d.paint ?? {}) as NonNullable<typeof d.paint> & { key?: unknown }
      return { ...d, back: { ...back, ...(typeof key === 'string' ? { url: await sign(key) } : {}) }, ...(typeof file === 'string' ? { paint: { ...paint, url: await sign(file) } } : {}) }
    })),
  }
}
const signed = (ps: Stored[]) => Promise.all(ps.map(async ({ key, bg_key, ...p }) => ({ ...p, url: await sign(key), bg: await sign(bg_key) })))

/** The people offered on a cover: their clean cut-out made, and the one talking while theirs is being made (not once
 *  none came out clean: clean cut-outs only, user 2026-12-19) */
const offered = (people: Row['people']) => (people ?? []).filter(p => p.cut === undefined || p.cut === 'ok' || (p.auto && p.cut === null))

async function statesOf(userId: string, clips: Clip[]): Promise<ThumbState[]> {
  const ids = clips.map(c => c.id)
  let rows: Array<Row & { remaking?: boolean }>
  try {
    rows = await sql<Row[]>`
      SELECT t.*, j.status AS job_status, j.payload AS job, (t.status IN ('queued', 'running') OR t.more) AND (
        -- waiting its turn in the queue isn't stuck (more covers asked for wait there too, their row 'done'); a run not
        -- heard from is, and so is one whose job is gone or failed
        (t.status <> 'queued' AND coalesce(j.status, '') <> 'queued' AND t.updated_at < now() - ${STUCK}::interval) OR coalesce(j.status, 'failed') IN ('failed', 'done')) AS stopped
      FROM clip_thumbnails t LEFT JOIN LATERAL (
        SELECT status, payload FROM jobs WHERE type = 'thumbnail' AND payload->>'clip_id' = t.clip_id::text ORDER BY created_at DESC LIMIT 1) j ON true
      WHERE t.clip_id = ANY(${ids})`
  } catch (e) {
    if (noTable(e)) return clips.map(c => ({ clip_id: c.id, status: 'unavailable' }))
    throw e
  }
  // (a cover made from the clip's title, before captions were asked for: as if there were none)
  rows = rows.filter(r => r.status !== 'done' || r.plan?.from !== 'title').map(shownRow)
  // (ready: a photo, or covers that are pictures of their own — the real-moment covers come before any photo, spec 014)
  const done = rows.filter(r => r.status === 'done' && r.plan && (r.photos?.length || r.plan.designs?.some(d => (d as { paint?: unknown }).paint)))
  const brands = done.length ? await brandsOf(userId, clips.filter(c => done.some(r => r.clip_id === c.id)).map(c => c.kit)) : new Map()
  const langs = await langsOf(clips)
  return Promise.all(clips.map(async (c): Promise<ThumbState> => {
    const r = rows.find(x => x.clip_id === c.id), lang = langInfo(langs.get(c.id), r && done.includes(r) ? r : undefined)
    if (!r) return { clip_id: c.id, status: 'none', lang }
    if (!done.includes(r)) return { clip_id: c.id, status: r.status === 'failed' || r.status === 'done' || r.stopped ? 'failed' : r.status, lang }
    // (being made till its designs come: the covers are the designs, the 20 pre-built styles are gone)
    if (designsDue(r.plan!, r.more && !r.stopped)) return { clip_id: c.id, status: 'running', lang }
    return {
      clip_id: c.id, status: 'done', more: r.more && !r.stopped, set: setOf(r.photos), ...(r.remaking ? { remaking: true } : {}), plan: await signedPlan(r.plan!), choice: r.choice, brand: brands.get(c.kit) ?? null, lang,
      photos: await signed(r.photos!),
      // (only those who cut out cleanly, and the one talking; more may come while the others are tried)
      people: await Promise.all(offered(r.people).map(async p => ({ id: p.id, face: await sign(p.face_key), auto: p.auto, share: typeof p.share === 'number' ? p.share : null, ...(FRAME_STRIP && p.strip ? { frames: true } : {}) }))),
      ...(artOf(r.plan).length ? { paintable: [...new Set(artOf(r.plan).map(c => c.person))] } : {}),
      finding: r.more && !r.stopped && !r.remaking && (r.people ?? []).some(p => !p.auto && p.cut === null),
      picks: Object.fromEntries(await Promise.all(Object.entries(r.picks ?? {}).map(async ([k, p]) => [k, {
        // (a cut not heard from in a few minutes stopped: it can be asked for again)
        status: p.status === 'making' && p.at && Date.now() - Date.parse(p.at) > 4 * 60_000 ? 'failed' : p.status,
        ...(p.photos ? { photos: await signed(p.photos) } : {}),
      }] as const))),
      uploads: Object.fromEntries(await Promise.all([...new Set(Object.values(r.choice?.custom ?? {}).flatMap(x => x.items.flatMap(i => i.key ?? [])))].map(async k => [k, await sign(k)] as const))),
      // (the clip's start or end moved since: the cover stays, "Make again" is offered)
      changed: r.clip_start_ms !== c.start_ms || r.clip_end_ms !== c.end_ms,
    }
  }))
}

export async function getThumbnails(userId: string, rawIds: unknown): Promise<ThumbState[]> {
  return statesOf(userId, await ownClips(userId, clipIdsOf(rawIds)))
}

/** Clips with no captions: what making them costs, and whether they are being made or found nobody speaking */
async function noWords(clips: Clip[]): Promise<ThumbState[]> {
  if (!clips.length) return []
  const rows = await sql<{ id: string; whole: boolean; job: string | null }[]>`
    SELECT c.id, coalesce((SELECT whole_video FROM transcripts WHERE video_id = c.video_id ORDER BY created_at DESC LIMIT 1), false) AS whole,
      (SELECT status FROM jobs WHERE type = 'transcribe' AND payload->>'clip_id' = c.id::text AND created_at > now() - interval '1 day' ORDER BY created_at DESC LIMIT 1) AS job
    FROM clips c WHERE c.id = ANY(${clips.map(c => c.id)})`
  return clips.map(c => {
    const r = rows.find(x => x.id === c.id)
    return {
      clip_id: c.id, status: 'no_words', credits: r?.whole || creditsMode() === 'off' ? 0 : captionCredits(c.end_ms - c.start_ms),
      // (a video read in full with no words here: nobody speaks in this clip)
      captions: r?.job === 'queued' || r?.job === 'processing' ? 'making' : r?.whole || r?.job === 'done' ? 'silent' : r?.job === 'failed' ? 'failed' : null,
    }
  })
}

/**
 * Starts the clips that have no thumbnail yet (`again`: those that have one too); the others come back as saved.
 * The words come from the clip's captions: one without any comes back as no_words, never with its title (user,
 * 2026-12-08: a clip named "2min" got covers saying "2min"). `text`: words the user typed instead, for one clip
 */
export async function makeThumbnails(userId: string, rawIds: unknown, again = false, rawText?: unknown, rawLang?: unknown): Promise<ThumbState[]> {
  const typed = textOf(rawText), lang = langOf(rawLang)
  const clips = await ownClips(userId, clipIdsOf(rawIds))
  const now = await statesOf(userId, clips)
  if (now.some(s => s.status === 'unavailable')) return now
  const todo = clips.filter((_, i) => now[i].status === 'none' || now[i].status === 'failed' || (again && now[i].status === 'done' && !now[i].more))
  if (!todo.length) return now

  const spoken = new Set((await sql<{ id: string }[]>`
    SELECT c.id FROM clips c WHERE c.id = ANY(${todo.map(c => c.id)}) AND EXISTS (
      SELECT 1 FROM transcript_words w WHERE w.start_ms >= c.start_ms AND w.start_ms < c.end_ms
        AND w.transcript_id = (SELECT id FROM transcripts WHERE video_id = c.video_id ORDER BY created_at DESC LIMIT 1))`).map(r => r.id))
  const ready = todo.filter(c => spoken.has(c.id) || typed)
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM jobs WHERE type = 'thumbnail' AND payload->>'user_id' = ${userId} AND created_at > now() - interval '24 hours'
      AND coalesce(payload->>'titles', '') <> 'true'`
  if (ready.length && n + ready.length > PER_DAY) throw err(`You can make ${PER_DAY} new thumbnails a day. Try again tomorrow.`, 429)

  for (const c of ready) {
    // (a run that died: its row still says it runs)
    const s = now.find(x => x.clip_id === c.id), dead = s?.status === 'failed' || (s?.status === 'done' && !s.more)
    await sql.begin(async tx => {
      // One run at a time for a clip: pressed twice, or in two tabs, is one job
      const [row] = await tx`
        INSERT INTO clip_thumbnails (clip_id, status) VALUES (${c.id}, 'queued')
        ON CONFLICT (clip_id) DO UPDATE SET status = 'queued', more = false, error = NULL, updated_at = now()
          WHERE clip_thumbnails.status NOT IN ('queued', 'running') OR ${dead}
        RETURNING clip_id`
      if (row) await tx`INSERT INTO jobs (type, payload, status) VALUES ('thumbnail', ${tx.json({ clip_id: c.id, video_id: c.video_id, user_id: userId, ...(typed ? { text: typed } : {}), ...(lang ? { lang } : {}) })}, 'queued')`
    })
  }
  const after = ready.length ? await statesOf(userId, clips) : now
  const silent = await noWords(todo.filter(c => !ready.includes(c)))
  return after.map(s => silent.find(x => x.clip_id === s.clip_id) ?? s)
}

/**
 * The cover's language changed after it was made (user, 2026-12-10): new titles in it, one small AI call; the photos,
 * people, style and the user's changes stay (shortcut-b jobs/thumbnail.ts retitle)
 */
export async function setThumbnailLang(userId: string, clipId: string, raw: unknown): Promise<ThumbState> {
  const lang = langOf(raw)
  if (!lang) throw err('Pick English, Native or Hybrid.', 400)
  const [clip] = await ownClips(userId, clipIdsOf([clipId]))
  const [now] = await statesOf(userId, [clip])
  if (now.status !== 'done') throw err('Make the thumbnail first.', 400)
  if (now.more) throw err('The covers are still being made. Try again in a moment.', 409)
  if (now.plan.from === 'typed') throw err('These covers use the words you typed: type them in the language you want.', 400)
  if (lang !== 'english' && !now.lang?.indic) throw err('This clip is in English.', 400)
  if (now.lang?.pending || now.lang?.now === lang) return now
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM jobs WHERE type = 'thumbnail' AND payload->>'user_id' = ${userId} AND payload->>'titles' = 'true' AND created_at > now() - interval '24 hours'`
  if (n >= RETITLES_PER_DAY) throw err('That’s a lot of language changes for one day. Try again tomorrow.', 429)
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('thumbnail', ${sql.json({ clip_id: clipId, video_id: clip.video_id, user_id: userId, lang, titles: true })}, 'queued')`
  return (await statesOf(userId, [clip]))[0]
}

/** New people cut out for covers, a day (each a few seconds of the worker, no AI) */
const PICKS_PER_DAY = 150
/**
 * The people the user picked for the cover (People tab): cut out from the frames the last Make thumbnail kept, unless
 * they already were. One pick at a time per clip and key; no AI, no credits
 */
export async function pickPeople(userId: string, clipId: string, raw: unknown): Promise<ThumbState> {
  const [clip] = await ownClips(userId, clipIdsOf([clipId]))
  const ids = (Array.isArray(raw) ? raw : []).filter((x): x is string => typeof x === 'string' && /^p\d$/.test(x))
  const [row] = await sql<Row[]>`SELECT * FROM clip_thumbnails WHERE clip_id = ${clipId}`
  if (row && (row.status !== 'done' || keptIn(row))) throw err('New covers are being made. Pick people when they are ready.', 409)
  const known = new Set(offered(row?.people).map(p => p.id))
  if (!row || row.status !== 'done' || !ids.length || !ids.every(id => known.has(id))) throw err('Pick people from this clip’s cover.', 400)
  const who = [...new Set(ids)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).join('+')
  if (!WHO.test(who)) throw err('Pick up to 8 people.', 400)
  const now = row.picks?.[who]
  const stale = now?.status === 'making' && (!now.at || Date.now() - Date.parse(now.at) > 4 * 60_000)
  if (!now || now.status === 'failed' || stale) {
    const [{ n }] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM jobs WHERE type = 'thumbnail_person' AND payload->>'user_id' = ${userId} AND created_at > now() - interval '24 hours'`
    if (n >= PICKS_PER_DAY) throw err('That’s a lot of people for one day. Try again tomorrow.', 429)
    await sql.begin(async tx => {
      await tx`UPDATE clip_thumbnails SET picks = coalesce(picks, '{}') || ${tx.json({ [who]: { status: 'making', at: new Date().toISOString() } } as never)} WHERE clip_id = ${clipId}`
      await tx`INSERT INTO jobs (type, payload, status) VALUES ('thumbnail_person', ${tx.json({ clip_id: clipId, who, user_id: userId })}, 'queued')`
    })
  }
  return (await statesOf(userId, [clip]))[0]
}

/**
 * More covers painted with the people the user chose (People tab; user 2026-12-21: painted covers have their people in
 * the picture), after the ones there: the worker paints two from the cut-outs it kept. Counts as a thumbnail of the day
 */
export async function paintPeople(userId: string, clipId: string, raw: unknown): Promise<ThumbState> {
  const [clip] = await ownClips(userId, clipIdsOf([clipId]))
  const ids = [...new Set((Array.isArray(raw) ? raw : []).filter((x): x is string => typeof x === 'string' && /^p\d$/.test(x)))]
  const [now] = await statesOf(userId, [clip])
  if (now.status !== 'done' || !ids.length || !ids.every(id => now.paintable?.includes(id))) throw err('Pick people from this clip’s cover.', 400)
  if (now.more) throw err('Covers are still being made. Try again when they are done.', 409)
  // (the titles being rewritten: the new covers would be in the old language)
  if (now.lang?.pending) throw err('The titles are being changed to another language. Try again in a moment.', 409)
  if (ids.length > 5) throw err('Pick up to 5 people.', 400)
  if ((now.plan.designs?.length ?? 0) >= MAX_DESIGNS) throw err(`This clip has ${MAX_DESIGNS} covers already. Press Make again for new ones.`, 400)
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM jobs WHERE type = 'thumbnail' AND payload->>'user_id' = ${userId} AND created_at > now() - interval '24 hours'
      AND coalesce(payload->>'titles', '') <> 'true'`
  if (n >= PER_DAY) throw err(`You can make ${PER_DAY} new thumbnails a day. Try again tomorrow.`, 429)
  await sql.begin(async tx => {
    // (pressed twice, or in two tabs: one job)
    const [row] = await tx`UPDATE clip_thumbnails SET more = true, updated_at = now() WHERE clip_id = ${clipId} AND status = 'done' AND (NOT more OR updated_at < now() - ${STUCK}::interval)
      AND NOT EXISTS (SELECT 1 FROM jobs WHERE type = 'thumbnail' AND payload->>'clip_id' = ${clipId} AND status = 'queued') RETURNING clip_id`
    if (row) await tx`INSERT INTO jobs (type, payload, status) VALUES ('thumbnail', ${tx.json({ clip_id: clipId, video_id: clip.video_id, user_id: userId, people: whoKey(ids) })}, 'queued')`
  })
  return (await statesOf(userId, [clip]))[0]
}

/** A person's frames as the tools saw them (People tab, for testing; FRAME_STRIP): asked for one person at a time, not
 *  with every cover (a few hundred faces each) */
export async function personFrames(userId: string, clipId: string, who: unknown): Promise<PersonFrames> {
  await ownClips(userId, clipIdsOf([clipId]))
  const [row] = await sql<Pick<Row, 'people'>[]>`SELECT coalesce(nullif(plan->'prev'->'people', 'null'::jsonb), people) AS people FROM clip_thumbnails WHERE clip_id = ${clipId}`
  const strip = FRAME_STRIP && typeof who === 'string' ? offered(row?.people).find(p => p.id === who)?.strip : undefined
  if (!strip) throw err('No frames for this person. Press Make again to see them.', 404)
  return { sheet: await sign(strip.key), tile: strip.tile, cols: strip.cols, items: strip.items }
}

/** Keeps what was chosen and typed for a clip's cover */
export async function saveThumbnail(userId: string, clipId: string, body: unknown): Promise<{ ok: true }> {
  await ownClips(userId, clipIdsOf([clipId]))
  const choice = cleanChoice(body, clipId), set = (body as { set?: unknown } | null)?.set
  await sql.begin(async tx => {
    const [row] = await tx<{ now: Stored[] | null; prev: Stored[] | null; kept: boolean }[]>`
      SELECT photos AS now, plan->'prev'->'photos' AS prev, coalesce(plan ? 'prev', false) AS kept FROM clip_thumbnails WHERE clip_id = ${clipId} AND plan IS NOT NULL FOR UPDATE`
    // (changes to the old covers that come after the new ones are there: nothing to put them on)
    if (!row || (typeof set === 'string' && set !== setOf(row.kept ? row.prev : row.now))) return
    if (row.kept) await tx`UPDATE clip_thumbnails SET plan = jsonb_set(plan, '{prev,choice}', ${tx.json(choice as never)}) WHERE clip_id = ${clipId}`
    else await tx`UPDATE clip_thumbnails SET choice = ${tx.json(choice as never)} WHERE clip_id = ${clipId}`
  })
  return { ok: true }
}

const text1 = (v: unknown) => (typeof v === 'string' ? [...v.replace(/\s+/g, ' ').trim()].slice(0, 60).join('') : '')
function textOf(raw: unknown) {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const t = { top: text1(o.top), key: text1(o.key), bottom: text1(o.bottom) }
  return t.key ? t : null
}

const UPLOAD_TYPES: Record<string, string> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }
const MAX_UPLOAD = 4 * 1024 * 1024
const MAX_UPLOADS = 40
async function listKeys(prefix: string): Promise<string[]> {
  const keys: string[] = []
  let token: string | undefined
  do {
    const page = await r2.send(new ListObjectsV2Command({ Bucket: R2_BUCKET, Prefix: prefix, ContinuationToken: token }))
    for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key)
    token = page.IsTruncated ? page.NextContinuationToken : undefined
  } while (token)
  return keys
}
async function uploadsOf(clipId: string): Promise<string[]> {
  const page = await r2.send(new ListObjectsV2Command({ Bucket: R2_BUCKET, Prefix: uploadPrefix(clipId) }))
  return (page.Contents ?? []).flatMap(o => o.Key ?? [])
}
/** A photo the user puts on a cover (made small in the browser first) */
export async function addThumbnailPhoto(userId: string, clipId: string, type: string, body: ArrayBuffer): Promise<{ key: string; url: string }> {
  await ownClips(userId, clipIdsOf([clipId]))
  const ext = UPLOAD_TYPES[type], b = new Uint8Array(body)
  // (what it says it is, and is)
  const real = b[0] === 0x89 && b[1] === 0x50 ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b[0] === 0x52 && b[8] === 0x57 ? 'webp' : null
  if (!ext || real !== ext) throw err('Add a JPG, PNG or WebP photo.', 400)
  if (b.length > MAX_UPLOAD) throw err('This photo is too big.', 413)
  if ((await uploadsOf(clipId)).length >= MAX_UPLOADS) throw err(`A clip's covers can have up to ${MAX_UPLOADS} added photos.`, 400)
  const key = `${uploadPrefix(clipId)}${crypto.randomUUID()}.${ext}`
  await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: b, ContentType: type }))
  return { key, url: await sign(key) }
}

// ── The cover the video starts with (spec 014 stage F, 24 Dec 2026) ──────────
// "Start my video with this cover": the finished cover (drawn in the browser, title and all) is kept as one file per clip,
// out of the folders "Make again" clears; the export lays it over the video's first frames (worker lib/coverFrame.ts):
// Instagram's default cover, and a frame YouTube offers as the Shorts thumbnail.
export const firstFrameKey = (clipId: string) => `clips/${clipId}/cover-first-frame.jpg`
const exists = (key: string) => r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: key })).then(() => true, () => false)

/** The cover this clip's video starts with, if one was chosen */
export async function getFirstFrame(userId: string, clipId: string): Promise<{ url: string | null }> {
  await ownClips(userId, clipIdsOf([clipId]))
  const key = firstFrameKey(clipId)
  return { url: (await exists(key)) ? await sign(key) : null }
}
/** Start the video with this cover (a JPG, the finished cover), or not (no body) */
export async function setFirstFrame(userId: string, clipId: string, type: string, body: ArrayBuffer | null): Promise<{ url: string | null }> {
  await ownClips(userId, clipIdsOf([clipId]))
  const key = firstFrameKey(clipId)
  if (!body || !body.byteLength) {
    await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key })).catch(() => {})
    return { url: null }
  }
  const b = new Uint8Array(body)
  if (type !== 'image/jpeg' || b[0] !== 0xff || b[1] !== 0xd8) throw err('The cover could not be kept. Try again.', 400)
  if (b.length > MAX_UPLOAD) throw err('This cover is too big.', 413)
  await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: b, ContentType: type }))
  return { url: await sign(key) }
}
/** For the export: the cover's file when the clip has one */
export async function firstFrameFor(clipId: string): Promise<string | null> {
  const key = firstFrameKey(clipId)
  return (await exists(key)) ? key : null
}

/** The stored files of these clips' thumbnails, to delete with them (read before the rows go) */
export async function thumbnailKeys(clipIds: string[]): Promise<string[]> {
  if (!clipIds.length) return []
  try {
    const rows = await sql<{ clip_id: string }[]>`SELECT clip_id FROM clip_thumbnails WHERE clip_id = ANY(${clipIds})`
    // Everything under each clip's folders: the photos, the people's faces and frames, the picks, the photos added
    const keys: string[] = []
    for (let i = 0; i < rows.length; i += 10) keys.push(...(await Promise.all(rows.slice(i, i + 10).map(r => Promise.all([listKeys(`thumbs/${r.clip_id}/`), uploadsOf(r.clip_id)]).then(x => [...x.flat(), firstFrameKey(r.clip_id)]).catch(() => []) ))).flat())
    return keys
  } catch (e) {
    if (!noTable(e)) console.error('[thumbnails] files not listed:', e)
    return []
  }
}
