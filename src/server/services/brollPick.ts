/**
 * B-roll picking — what a clip should show and from where. Shared word for word by the worker
 * (Make my clips, AI Edit: shortcut-b src/lib/brollPick.ts) and the website (the editor's AI B-rolls
 * ▸ Get B-rolls: shortcut-f src/server/services/brollPick.ts); only the two import lines differ.
 * Keep them in step.
 *
 * Picking (a wrong shot is worse than none):
 *   1. Gemini reads the clip's lines and picks up to 3 moments, each with 2–3 English searches, whether
 *      the talk there is about India, and — when it names one Indian place, festival, dish or dance — the
 *      English Wikipedia article for it ("Charminar", "Rangoli"), for a real photo.
 *   2. Each moment gets up to CANDIDATES stock videos from those searches (2026-12-14, stricter: no
 *      animals unless the talk is about them; for Indian talk only videos tagged as Indian) and, for a
 *      named Indian thing, up to PHOTO_CANDIDATES real photos of it from Wikimedia Commons (Pixabay has
 *      almost none of Hyderabad, Tirupati, Sankranti…; user 2026-12-14: "add commons photos for regional
 *      moments").
 *   3. One Gemini call looks at every candidate's picture and picks the one that shows what is said
 *      — or none.
 *
 * Stock: Pixabay with PIXABAY_API_KEY (users are shown the videos are from Pixabay; searches cached
 * 24 h as its API terms ask), Pexels too when PEXELS_API_KEY is set. Both free for commercial use.
 * Wikimedia Commons needs no key (a User-Agent; it often answers "too busy": tried again, then skipped).
 * Photos: every free licence (public domain, CC0, CC BY, CC BY-SA — user 2026-12-14), each with its credit.
 * Env: BROLL_PHOTOS=off leaves Commons out. PEXELS_API_URL / PIXABAY_API_URL / COMMONS_API_URL only for testing.
 */
import { buildLines, type FinderWord } from './clipFinder'
import { askGemini, type GeminiPart } from '@/lib/gemini'

export const MAX_BROLL = 3
const MIN_MS = 1500, MAX_MS = 3000
const HOOK_MS = 3000       // never over the hook at the start…
const TAIL_MS = 2000       // …or the last 2 s

/**
 * How much B-roll (the editor's AI B-rolls slider, user 2026-12-14: "the higher the bar the higher the
 * usage … 5 levels"): 1 Minimal … 5 Max. 3 is Make my clips' own (up to 3, 5 s apart, strict). Higher
 * levels take more moments, closer together, and looser ones (a picture of the general idea is fine);
 * lower ones only the clearest. The rules on what is never shown hold at every level.
 */
export type BrollLevel = 1 | 2 | 3 | 4 | 5
export const BROLL_LEVEL_DEFAULT: BrollLevel = 3
const LEVELS: Record<BrollLevel, { max: number; apartMs: number }> = {
  1: { max: 1, apartMs: 10000 },
  2: { max: 2, apartMs: 7000 },
  3: { max: MAX_BROLL, apartMs: 5000 },
  4: { max: 5, apartMs: 3500 },
  5: { max: 8, apartMs: 2000 },
}
/** A level from anything (a request's number): 1–5, else the default */
export function brollLevel(x: unknown): BrollLevel {
  const n = Math.round(Number(x))
  return (n >= 1 && n <= 5 ? n : BROLL_LEVEL_DEFAULT) as BrollLevel
}
export const brollLevelPlan = (level: BrollLevel) => LEVELS[level]
/** Stock videos looked at for one moment */
export const CANDIDATES = 6
/** Wikimedia Commons photos looked at for a moment that names one Indian place, festival, dish or dance */
export const PHOTO_CANDIDATES = 3

export interface BrollMoment {
  start_ms: number; end_ms: number
  /** English stock searches, the best first */
  queries: string[]
  /** What is said there (for the pick) */
  said: string
  /** The talk there is about India (Indian people, places, food, customs): only footage that looks Indian */
  indian?: boolean
  /** One Indian place, festival, dish or dance named there, as a Wikimedia Commons search ("Charminar") */
  photo?: string
}
/** A stock video, as the editor's stock search lists it (server/services/stock.ts StockItem) — or a
 *  Wikimedia Commons photo, as its photo search lists it (StockPhoto) */
export interface StockCandidate {
  /** "pixabay:<id>" / "pexels:<id>" / "wikimedia:<page id>" — the same one is saved once per user */
  ref: string
  provider: 'pixabay' | 'pexels' | 'wikimedia'
  /** Absent: a video */
  kind?: 'video' | 'photo'
  title: string
  /** A small picture of it, and a small file to preview it (a photo: the small picture) */
  thumb: string; preview: string
  /** The file used (a video: 720p or more; a photo: about 1280 px on its long side) */
  url: string
  width: number; height: number; duration: number
  /** A Commons photo: "Author · CC BY-SA 4.0 · Wikimedia Commons", and its file page */
  credit?: string
  page?: string
  /** A Commons photo: its original file (when not too big), for a sharp full-screen crop */
  full?: string
}

export const brollPhotosOn = () => process.env.BROLL_PHOTOS !== 'off'

/**
 * Up to 3 moments in the clip (clip-relative ms) where a stock shot of what is being described
 * would help, each with English searches. Gemini reads the clip's lines once; moments are then held
 * to 1.5–3 s, kept out of the first 3 s and last 2 s, and at least 5 s apart.
 */
/** Another AI for the B-roll asks (AI Edit sends them to Claude); missing = Gemini */
export type BrollAsk = (input: string | GeminiPart[], opts: { json: true; temperature: number }) => Promise<string>

/** What to look for, by level: the clearest moment only … every moment a picture can show */
const PICK_HOW: Record<BrollLevel, string> = {
  1: 'Pick at most 1 line: only the single moment where the speaker describes a concrete thing, place or action that a stock video would show best. Picking nothing is better than a weak pick.',
  2: 'Pick up to 2 lines where the speaker describes a concrete thing, place or action that a stock video could show (e.g. "a crowded cinema hall", "rain on a city street", "cooking biryani"), only the clearest. Picking nothing is better than a weak pick.',
  3: `Pick up to ${MAX_BROLL} lines where the speaker describes a concrete thing, place or action that a stock video could show (e.g. "a crowded cinema hall", "rain on a city street", "cooking biryani"). Picking nothing is better than a weak pick.`,
  4: 'Pick up to 5 lines where the speaker describes a thing, place, action or situation that a stock video could show (e.g. "a crowded cinema hall", "cooking biryani", "working late at a desk", "a busy street", "counting money"). A line that is only loosely visual is fine when a picture of its general idea would still fit.',
  5: 'Pick up to 8 lines: as many moments as a stock video could show — every thing, place, action or situation described, including general ones (e.g. "working late at a desk", "a busy street", "counting money", "travelling", "a film set"). Use every line that has something a picture can show.',
}

export async function pickBrollMoments(words: FinderWord[], clipStart: number, clipEnd: number, ask: BrollAsk = askGemini, level: BrollLevel = BROLL_LEVEL_DEFAULT): Promise<BrollMoment[]> {
  const { max, apartMs } = LEVELS[level]
  const lines = buildLines(words.filter(w => w.start_ms >= clipStart && w.end_ms <= clipEnd))
  if (lines.length < 2) return []
  const text = lines.map(l => `L${l.index} [${((l.start_ms - clipStart) / 1000).toFixed(1)}s] ${l.text}`).join('\n')
  const prompt = `You add B-roll (short stock video shots) to a vertical clip. The speech can be Telugu, Hindi, Tamil or another Indian language mixed with English.

Clip lines (L<number> [seconds from clip start] text):
${text}

${PICK_HOW[level]} Skip moments where the speaker's own face or reaction matters (a joke's punchline, strong emotion, a direct address to the viewer), anything about specific real people or brands, and moments about people's feelings, relationships or the speaker's own life (a mother and son, friendship, love, a struggle): footage of strangers looks random there.
For each, write 2 or 3 short English stock-footage searches (2-4 words each), the most exact first, then a broader one. When the talk is about India or an Indian place, food, festival or custom, say so in the search (e.g. "Hyderabad street traffic", "Indian wedding dance").
"indian": true when what would be shown is Indian (Indian people, an Indian place, food, festival or custom), else false.
"photo": only when the line names or clearly describes ONE specific Indian place, landmark, temple, festival, dish, dance or craft: the title of its English Wikipedia article, spelled the way Wikipedia spells it (e.g. "Charminar", "Venkateswara Temple, Tirumala", "Makar Sankranti", "Hyderabadi biryani", "Kuchipudi", "Rangoli" for muggulu/kolam, "Bathukamma"). Leave it out otherwise, and never a person's name.
Return ONLY JSON: [{"start_line": n, "end_line": n, "queries": ["...", "..."], "indian": false}]. [] is fine.`

  const out = await ask(prompt, { json: true, temperature: 0 })
  const match = out.match(/\[[\s\S]*\]/)
  if (!match) return []
  const raw = JSON.parse(match[0]) as Array<{ start_line?: number; end_line?: number; queries?: unknown; query?: unknown; indian?: unknown; photo?: unknown }>
  const dur = clipEnd - clipStart
  const moments: BrollMoment[] = []
  // in the order they are said; a shot too close to the one before starts later within its own line (2026-12-14)
  raw.sort((x, y) => Number(x.start_line) - Number(y.start_line))
  for (const r of raw) {
    const a = lines[Number(r.start_line)], b = lines[Number(r.end_line ?? r.start_line)]
    const list = Array.isArray(r.queries) ? r.queries : [r.query]
    const queries = [...new Set(list.filter((q): q is string => typeof q === 'string').map(q => q.trim().slice(0, 60)).filter(Boolean))].slice(0, 3)
    if (!a || !b || !queries.length) continue
    const saidEnd = b.end_ms - clipStart
    const start = Math.max(HOOK_MS, a.start_ms - clipStart, ...moments.map(m => m.end_ms + apartMs))
    const end = Math.min(start + MAX_MS, Math.max(start + MIN_MS, saidEnd), dur - TAIL_MS)
    if (end - start < MIN_MS) continue
    // over its own words for at least 1.5 s (a line said in the hook is not shown over the next one's words)
    if (Math.min(end, saidEnd) - start < MIN_MS) continue
    const said = lines.slice(a.index, b.index + 1).map(l => l.text).join(' ').slice(0, 300)
    const photo = typeof r.photo === 'string' ? r.photo.trim().slice(0, 40) : ''
    moments.push({ start_ms: Math.round(start), end_ms: Math.round(end), queries, said, indian: r.indian === true, ...(photo ? { photo } : {}) })
    if (moments.length >= max) break
  }
  return moments.sort((x, y) => x.start_ms - y.start_ms)
}

// ── Stricter picking (user, 2026-12-14: "Indian mother son bonding" got a monkey with its babies) ──
// Stock searches match words loosely ("indian" finds "Indian Beach, Oregon", an "Indian spot-billed duck",
// the Indian flag), so the videos are sorted before Gemini sees them.
const ANIMALS = /\b(animals?|monkeys?|macaques?|primates?|apes?|baboons?|gelada|gorillas?|chimpanzees?|kangaroos?|joey|marsupials?|mammals?|wildlife|birds?|chicks?|ducks?|ducklings?|geese|goose|swans?|parrots?|pigeons?|dogs?|puppy|puppies|cats?|kittens?|pets?|sheep|lambs?|goats?|cows?|calf|cattle|buffalo|horses?|donkeys?|camels?|elephants?|lions?|tigers?|bears?|deer|fox|wolves|wolf|rabbits?|squirrels?|fish|insects?|butterfly|butterflies|bees?|spiders?|snakes?)\b/i
const INDIA = /\b(india|indian|hindu|hindi|telugu|tamil|kannada|malayalam|bengali|punjabi|marathi|gujarati|desi|south asian|sari|saree|lehenga|kurta|sherwani|dhoti|bindi|mehndi|rangoli|diwali|holi|sankranti|pongal|onam|ganesh|tiranga|rupees?|hyderabad|telangana|andhra|chennai|mumbai|delhi|bangalore|bengaluru|kolkata|kerala|goa|varanasi|rajasthan|jaipur|agra|taj mahal|charminar|tirupati|tirumala|kochi|pune|rickshaw|auto-rickshaw|chai|biryani|masala|dosa|idli|bollywood|tollywood)\b/i

/**
 * Whether a stock video may be shown for a moment: no animal unless the talk is about one (never animals
 * standing in for people); when the talk is about India, only a video whose tags say it is Indian. A
 * Commons photo was searched for by the thing's own name: it passes (Gemini still looks at it).
 */
export function fitsMoment(c: StockCandidate, m: { queries: string[]; indian?: boolean }): boolean {
  if (c.kind === 'photo') return true
  if (ANIMALS.test(c.title) && !ANIMALS.test(m.queries.join(' '))) return false
  if (m.indian && !INDIA.test(c.title)) return false
  return true
}

/**
 * Candidates for a moment: up to CANDIDATES stock videos — the searches' results taken in turn (the
 * first search's best, the second's best, …), each video once, Pixabay first, then Pexels when it is set
 * up, only those that fit the moment (fitsMoment) — then, when the moment names one Indian place,
 * festival, dish or dance, up to PHOTO_CANDIDATES Wikimedia Commons photos of it.
 */
export async function searchCandidates(queries: string[], m: { indian?: boolean; photo?: string } = {}): Promise<StockCandidate[]> {
  const [lists, photos] = await Promise.all([
    Promise.all(queries.flatMap(q => [
      ...(process.env.PIXABAY_API_KEY ? [searchPixabay(q).catch(() => [])] : []),
      ...(process.env.PEXELS_API_KEY ? [searchPexels(q).catch(() => [])] : []),
    ])),
    m.photo && brollPhotosOn() ? searchCommonsPhotos(m.photo).catch(() => []) : Promise.resolve([]),
  ])
  const out: StockCandidate[] = []
  for (let k = 0; out.length < CANDIDATES && lists.some(l => l.length > k); k++) {
    for (const l of lists) {
      const c = l[k]
      if (c && !out.some(o => o.ref === c.ref) && out.length < CANDIDATES && fitsMoment(c, { queries, indian: m.indian })) out.push(c)
    }
  }
  return [...out, ...photos.slice(0, PHOTO_CANDIDATES)]
}

/**
 * Which candidate shows what is said, for each moment — or none. One Gemini call with every
 * candidate's picture. The answer per moment: an index into its candidates, or null.
 */
/** How sure the pick must be, by level (the never-pick rules hold at every level) */
const CHOOSE_HOW: Record<BrollLevel, string> = {
  1: 'For each moment, pick the ONE candidate that shows exactly what the speaker is talking about — a near-perfect match. Answer null otherwise: when in any doubt, answer null.',
  2: 'For each moment, pick the ONE candidate that clearly shows the point of what the speaker is talking about, as a viewer would expect to see it — not just one word of it. Answer null when none clearly fits: a wrong, generic or random shot is worse than none, so when unsure, answer null.',
  3: 'For each moment, pick the ONE candidate that clearly shows the point of what the speaker is talking about, as a viewer would expect to see it — not just one word of it. Answer null when none clearly fits: a wrong, generic or random shot is worse than none, so when unsure, answer null.',
  4: 'For each moment, pick the ONE candidate that best shows what the speaker is talking about; one that shows its general idea or setting is fine. Answer null when none relates to what is said.',
  5: 'For each moment, pick the ONE candidate that best relates to what the speaker is talking about, its general idea, setting or mood included. Answer null only when no candidate relates to it at all.',
}

export async function chooseBroll(moments: Array<{ said: string; queries: string[]; indian?: boolean; photo?: string; candidates: StockCandidate[] }>, ask: BrollAsk = askGemini, level: BrollLevel = BROLL_LEVEL_DEFAULT): Promise<Array<number | null>> {
  const parts: GeminiPart[] = []
  const shown: number[][] = []
  for (const [mi, m] of moments.entries()) {
    parts.push({ text: `Moment M${mi + 1}. The speaker says (may be Telugu/Hindi/Tamil mixed with English): "${m.said}"\nSearched for: ${[...m.queries, ...(m.photo ? [m.photo] : [])].join(' / ')}\nAbout India: ${m.indian ? 'yes' : 'no'}` })
    const ok: number[] = []
    for (const [ci, c] of m.candidates.entries()) {
      const img = await thumbnail(c.thumb)
      if (!img) continue
      parts.push({ text: c.kind === 'photo'
        ? `M${mi + 1} candidate C${ci + 1} (a real PHOTO from Wikimedia Commons, file "${c.title}")`
        : `M${mi + 1} candidate C${ci + 1} (a stock VIDEO, tagged: ${c.title})` })
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: img } })
      ok.push(ci)
    }
    shown.push(ok)
  }
  if (!shown.some(s => s.length)) return moments.map(() => null)
  parts.push({ text: `Each candidate picture is the first frame of a stock VIDEO, or a real PHOTO. It would fill the whole vertical video (cropped to its middle) for 2-3 seconds while the speaker, unseen, says the words of its moment.
${CHOOSE_HOW[level]}
Never pick:
- an animal, unless the speaker is talking about that animal (animals or objects never stand in for people: a monkey with its baby is not "a mother and son")
- a picture whose main subject is a person's face (it would look like someone in the video), text or logos as the main subject, a map, a diagram or a drawing
- when the moment is about India: anything that does not clearly look Indian (Western people, families, offices, homes or streets are wrong)
- anything unsafe for work.
When a PHOTO shows the exact place, landmark, festival, dish or dance the speaker names, prefer it to a generic video.
Return ONLY JSON: [{"moment": "M1", "pick": "C2"}, {"moment": "M2", "pick": null}, ...], one entry per moment.` })
  const out = await ask(parts, { json: true, temperature: 0 })
  const match = out.match(/\[[\s\S]*\]/)
  const raw = match ? (JSON.parse(match[0]) as Array<{ moment?: unknown; pick?: unknown }>) : []
  return moments.map((_, mi) => {
    const r = raw.find(x => String(x.moment ?? '').replace(/\D/g, '') === String(mi + 1))
    const ci = typeof r?.pick === 'string' ? Number(r.pick.replace(/\D/g, '')) - 1 : NaN
    return Number.isInteger(ci) && shown[mi].includes(ci) ? ci : null
  })
}

/** A candidate's picture as base64 JPEG (null when it can't be fetched) */
async function thumbnail(url: string): Promise<string | null> {
  if (!url) return null
  try {
    // (Wikimedia refuses requests that don't say who is asking)
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: COMMONS_HEADERS })
    if (!res.ok) return null
    const body = Buffer.from(await res.arrayBuffer())
    return body.length > 0 && body.length < 2_000_000 ? body.toString('base64') : null
  } catch {
    return null
  }
}

type PexelsFile = { link: string; width: number; height: number; file_type?: string }
type PexelsVideo = { id: number; url: string; image: string; duration: number; video_files: PexelsFile[] }

/** Pexels results with a file of at least 720p (portrait first, then landscape) */
async function searchPexels(query: string): Promise<StockCandidate[]> {
  const base = process.env.PEXELS_API_URL ?? 'https://api.pexels.com'
  const out: StockCandidate[] = []
  for (const orientation of ['portrait', 'landscape']) {
    const res = await fetch(`${base}/videos/search?${new URLSearchParams({ query, orientation, per_page: '10' })}`, {
      headers: { Authorization: process.env.PEXELS_API_KEY! },
    })
    if (!res.ok) throw new Error(`Pexels ${res.status}`)
    const data = await res.json() as { videos?: PexelsVideo[] }
    for (const v of data.videos ?? []) {
      // The smallest mp4 that is still 720p or more; the smallest of all to preview
      const files = (v.video_files ?? []).filter(f => (f.file_type ?? 'video/mp4') === 'video/mp4')
      const big = files.filter(f => Math.min(f.width, f.height) >= 720).sort((a, b) => a.width * a.height - b.width * b.height)[0]
      const small = [...files].sort((a, b) => a.width * a.height - b.width * b.height)[0]
      if (!big || !small) continue
      const title = v.url?.split('/').filter(Boolean).pop()?.replace(/-\d+$/, '').replace(/-/g, ' ') || query
      out.push({ ref: `pexels:${v.id}`, provider: 'pexels', title, thumb: v.image, preview: small.link, url: big.link, width: big.width, height: big.height, duration: v.duration })
    }
  }
  return out
}

type PixabayFile = { url: string; width: number; height: number; thumbnail?: string }
type PixabayHit = { id: number; tags?: string; duration?: number; isAiGenerated?: boolean; isLowQuality?: boolean; videos: Record<string, PixabayFile> }
const pixabayCache = new Map<string, { at: number; hits: PixabayHit[] }>()

/**
 * Pixabay results with a file of at least 720p, vertical videos first (the API has no orientation
 * filter); AI-made and low-quality ones left out. Searches are cached for 24 h, as Pixabay's API terms ask.
 */
async function searchPixabay(query: string): Promise<StockCandidate[]> {
  const key = query.toLowerCase()
  let hits = pixabayCache.get(key)
  if (!hits || Date.now() - hits.at > 24 * 3600_000) {
    const base = process.env.PIXABAY_API_URL ?? 'https://pixabay.com'
    const params = new URLSearchParams({ key: process.env.PIXABAY_API_KEY!, q: query.slice(0, 100), safesearch: 'true', per_page: '20' })
    const res = await fetch(`${base}/api/videos/?${params}`)
    if (!res.ok) throw new Error(`Pixabay ${res.status}`)
    hits = { at: Date.now(), hits: ((await res.json()) as { hits?: PixabayHit[] }).hits ?? [] }
    pixabayCache.set(key, hits)
  }
  const found = hits.hits.flatMap(h => {
    if (h.isAiGenerated || h.isLowQuality) return []
    const files = Object.values(h.videos ?? {}).filter(f => f?.url)
    const big = files.filter(f => Math.min(f.width, f.height) >= 720).sort((a, b) => a.width * a.height - b.width * b.height)[0]
    const small = [...files].sort((a, b) => a.width * a.height - b.width * b.height)[0]
    if (!big || !small) return []
    return [{
      ref: `pixabay:${h.id}`, provider: 'pixabay' as const, title: (h.tags ?? query).split(',').slice(0, 3).map(t => t.trim()).join(', '),
      thumb: small.thumbnail ?? big.thumbnail ?? '', preview: small.url, url: big.url, width: big.width, height: big.height, duration: h.duration ?? 0,
    }]
  })
  return [...found.filter(c => c.height > c.width), ...found.filter(c => c.height <= c.width)]
}

// ── Wikimedia Commons photos (regional moments) ────────────────────────────────
// As the website's photo search (server/services/stock.ts searchWikimediaPhotos): no key, a User-Agent
// on every request, pictures served in its standard widths (500, 1280 … px). Photos only (JPEG: no maps,
// diagrams or drawings), big enough to fill the reel, under a free licence that allows commercial use.

export const COMMONS_HEADERS = { 'User-Agent': 'Shortcut/1.0 (reel editor B-roll; stock photo search)' }
const COMMONS_W = 1280, COMMONS_THUMB_W = 500
/** The picture's short side at least this (cropped to the 9:16 reel) */
const COMMONS_MIN_PX = 900
/** The original file is used for a full-screen photo up to this size (bigger: the 1280 px copy) */
const FULL_MAX_BYTES = 20 * 1024 * 1024
const commonsCache = new Map<string, { at: number; items: StockCandidate[] }>()

/** Public domain, CC0, CC BY and CC BY-SA (any version): free to use commercially, with a credit */
export function freeLicence(name: string): boolean {
  const l = name.trim().toLowerCase()
  return /^(public domain|pd(-[a-z0-9-]+)?|cc0( 1\.0)?|cc[ -]by(-sa)?( \d(\.\d)?)?( [a-z]{2,4})?)$/.test(l)
}

/** Text of a bit of a file page's HTML (the author is a link, often) */
const plainText = (html: string) => html.replace(/<[^>]*>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim()

type CommonsPage = {
  pageid: number; title: string; index?: number
  imageinfo?: Array<{ url: string; size?: number; descriptionurl?: string; thumburl?: string; thumbwidth?: number; thumbheight?: number; width: number; height: number; mime: string; extmetadata?: Record<string, { value?: string } | undefined> }>
}

/** A Commons search result as a candidate, or null when it is not a usable photo */
export function commonsPhoto(p: CommonsPage): StockCandidate | null {
  const ii = p.imageinfo?.[0]
  if (!ii || ii.mime !== 'image/jpeg' || Math.min(ii.width, ii.height) < COMMONS_MIN_PX) return null
  if (Math.max(ii.width / ii.height, ii.height / ii.width) > 2.2) return null   // (panoramas: too little left once cropped to the reel)
  const meta = (k: string) => plainText(ii.extmetadata?.[k]?.value ?? '')
  const licence = meta('LicenseShortName')
  if (!freeLicence(licence)) return null
  const scaled = ii.width > COMMONS_W && !!ii.thumburl && !!ii.thumbwidth && !!ii.thumbheight
  const url = scaled ? ii.thumburl! : ii.url
  return {
    ref: `wikimedia:${p.pageid}`, provider: 'wikimedia', kind: 'photo',
    title: p.title.replace(/^File:/, '').replace(/\.[A-Za-z0-9]+$/, '').replace(/_/g, ' ').slice(0, 120),
    thumb: scaled ? url.replace(`/${COMMONS_W}px-`, `/${COMMONS_THUMB_W}px-`) : url, preview: '', url,
    width: scaled ? ii.thumbwidth! : ii.width, height: scaled ? ii.thumbheight! : ii.height, duration: 0,
    credit: [meta('Artist').slice(0, 80), licence, 'Wikimedia Commons'].filter(Boolean).join(' · '),
    ...(ii.descriptionurl ? { page: ii.descriptionurl } : {}),
    ...(scaled && (ii.size ?? Infinity) <= FULL_MAX_BYTES ? { full: ii.url } : {}),
  }
}

const commonsApi = () => process.env.COMMONS_API_URL ?? 'https://commons.wikimedia.org/w/api.php'
const wikipediaApi = () => process.env.WIKIPEDIA_API_URL ?? 'https://en.wikipedia.org/w/api.php'
const IMAGE_INFO = { prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: String(COMMONS_W), iiextmetadatafilter: 'LicenseShortName|Artist' }

/** A Wikimedia API answer (null: it failed, or "too busy" — its search often is) */
async function wikiGet<T>(base: string, params: Record<string, string>): Promise<T | null> {
  const res = await fetch(`${base}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`, { headers: COMMONS_HEADERS, signal: AbortSignal.timeout(15_000) }).catch(() => null)
  if (!res?.ok) return null
  const data = await res.json().catch(() => null) as (T & { error?: unknown }) | null
  return data && !data.error ? data : null
}

/**
 * The photos of the English Wikipedia article about the thing ("Charminar", "Hyderabadi biryani"; the
 * article's own picture first), read from Commons with their licences. Found by the article's title, not
 * by a search: Commons' search was "too busy" for whole afternoons (2026-12-14), a title lookup never is.
 * Files only Wikipedia has (film posters and other non-free pictures) are not on Commons, so never come.
 * No article by that name: the first word's ("Sankranti kites" → "Sankranti").
 */
async function articlePhotos(query: string): Promise<StockCandidate[]> {
  const words = query.trim().split(/\s+/)
  for (const title of [...new Set([query.trim(), ...(words.length > 1 ? [words[0]] : [])])]) {
    const d = await wikiGet<{ query?: { pages?: Array<{ missing?: boolean; pageimage?: string; images?: Array<{ title: string }> }> } }>(wikipediaApi(), {
      action: 'query', titles: title, redirects: '1', prop: 'images|pageimages', imlimit: '50', piprop: 'name',
    })
    const page = d?.query?.pages?.[0]
    if (!page || page.missing) continue
    const files = [...new Set([...(page.pageimage ? [`File:${page.pageimage.replace(/_/g, ' ')}`] : []), ...(page.images ?? []).map(i => i.title)])]
      .filter(t => /\.jpe?g$/i.test(t)).slice(0, 40)
    if (!files.length) continue
    const c = await wikiGet<{ query?: { pages?: CommonsPage[] } }>(commonsApi(), { action: 'query', titles: files.join('|'), ...IMAGE_INFO })
    const byTitle = new Map((c?.query?.pages ?? []).map(p => [p.title, p]))
    const out = files.flatMap(t => { const p = byTitle.get(t); return p?.pageid ? (commonsPhoto(p) ?? []) : [] })
    if (out.length) return out
  }
  return []
}

/** Commons' own search for the photos (null: it was too busy — asked once more, a little later) */
async function commonsSearch(query: string): Promise<StockCandidate[] | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, 2000))
    const d = await wikiGet<{ query?: { pages?: CommonsPage[] } }>(commonsApi(), {
      action: 'query', generator: 'search', gsrnamespace: '6', gsrsearch: `${query.slice(0, 60)} filetype:bitmap`, gsrlimit: '15', ...IMAGE_INFO,
    })
    if (d) return (d.query?.pages ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).flatMap(p => commonsPhoto(p) ?? [])
  }
  return null
}

/**
 * Real photos of one Indian place, festival, dish or dance from Wikimedia Commons, best first (kept 24 h):
 * the Wikipedia article's photos of it, then — when those are fewer than PHOTO_CANDIDATES — Commons' search.
 */
export async function searchCommonsPhotos(query: string): Promise<StockCandidate[]> {
  const key = query.toLowerCase()
  const hit = commonsCache.get(key)
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.items
  const article = await articlePhotos(query).catch(() => [])
  let items = article
  if (article.length < PHOTO_CANDIDATES) {
    const found = await commonsSearch(query).catch(() => null)
    if (found === null && !article.length) {
      console.log(`[broll] Wikimedia: no article for "${query}" and Commons search too busy: no photos this time`)
      return []   // (not kept: asked again next time)
    }
    items = [...article, ...(found ?? []).filter(f => !article.some(a => a.ref === f.ref))]
  }
  commonsCache.set(key, { at: Date.now(), items })
  return items
}

/** One Commons photo by its page id ("wikimedia:<id>" without the prefix): re-read from Commons, never from what a browser sent */
export async function commonsPhotoById(pageid: string): Promise<StockCandidate | null> {
  if (!/^\d{1,12}$/.test(pageid)) return null
  const d = await wikiGet<{ query?: { pages?: CommonsPage[] } }>(commonsApi(), { action: 'query', pageids: pageid, ...IMAGE_INFO })
  const page = d?.query?.pages?.[0]
  return page ? commonsPhoto(page) : null
}

/**
 * Where a full-screen Commons photo is kept: the user's photos (overlays/<user>/, so Media ▸ Import
 * shows it), "<ref>--<safe name>-reel.jpg" — the same name from the worker and the website, so one copy
 * serves Make my clips and the editor
 */
export function photoKey(userId: string, c: Pick<StockCandidate, 'ref' | 'title'>): string {
  const safe = (t: string) => t.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80)
  const name = safe(`Wikimedia ${(c.title || 'photo').split(',').slice(0, 3).join(' ')}`).slice(0, 60) || 'Wikimedia'
  return `overlays/${userId}/${c.ref.replace(/:/g, '-')}--${name}-reel.jpg`
}
