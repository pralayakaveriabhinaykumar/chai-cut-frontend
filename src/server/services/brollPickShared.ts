/**
 * The part of the B-roll picker both repos share (B-roll v2 task 9.5): the levels, what a stock candidate is, which
 * candidates fit a moment, where shots may go, and how a Commons or Unsplash photo is read. It imports nothing and
 * reads no settings, so the same bytes serve the worker (src/lib/brollPickShared.ts) and the website
 * (src/server/services/brollPickShared.ts); brollPickShared.test.ts holds the two to one fingerprint
 * (brollPickShared.json). What differs by repo — the searches, the AI asks, the recorder — stays in brollPick.ts.
 * Change it in one repo, copy it to the other, and set sha256 in both brollPickShared.json.
 */

export const MIN_MS = 1500, MAX_MS = 3000

export const HOOK_MS = 3000       // never over the hook at the start…

export const TAIL_MS = 2000       // …or the last 2 s

/**
 * How much B-roll (the editor's AI B-rolls slider, user 2026-12-14: "the higher the bar the higher the
 * usage … 5 levels"): 1 Minimal … 5 Max. 3 is Make my clips' own. Higher levels take more moments,
 * closer together, and looser ones (a picture of the general idea is fine); lower ones only the clearest.
 * The rules on what is never shown hold at every level.
 * 2026-12-15 (user: "why is gemini limited to 3 brolls … look for the best possible places"): from level 3
 * up there is no fixed number. Gemini marks every line a picture could show; every pick is checked (the
 * video itself watched, chooseAndVerify); then the best are placed while the speaker stays on screen for
 * at least (1 − share) of the clip, with apartMs between shots. Levels 1–2 keep their 1 and 2.
 */
export type BrollLevel = 1 | 2 | 3 | 4 | 5

export const BROLL_LEVEL_DEFAULT: BrollLevel = 3

export const LEVELS: Record<BrollLevel, { max: number; apartMs: number; share: number }> = {
  1: { max: 1, apartMs: 10000, share: 0.15 },
  2: { max: 2, apartMs: 7000, share: 0.25 },
  3: { max: Infinity, apartMs: 3000, share: 0.4 },
  4: { max: Infinity, apartMs: 2500, share: 0.5 },
  5: { max: Infinity, apartMs: 2000, share: 0.6 },
}

/** Moments looked into for a clip with no fixed number: one per 5 s of clip, at most this many */
export const MOMENTS_MAX = 12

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
  /** How much a picture helps there — Gemini's score of the line: 3 a lot (a clear scene), 2 it helps, 1 a little */
  priority?: number
  /** Where its words end (clip-relative ms): the shot may start later, up to 1.5 s before this, to make room */
  room_end_ms?: number
}

/** A stock video, as the editor's stock search lists it (server/services/stock.ts StockItem) — or a
 *  Wikimedia Commons photo, as its photo search lists it (StockPhoto) */
export interface StockCandidate {
  /** "pixabay:<id>" / "pexels:<id>" / "coverr:<id>" / "wikimedia:<page id>" / "unsplash:<id>" — the same one is saved once per user;
   *  "ai:<asset video id>": an AI B-roll picture already made for the clip (Agentic B-roll, lib/aiBroll.ts), its title the description */
  ref: string
  provider: 'pixabay' | 'pexels' | 'coverr' | 'wikimedia' | 'unsplash' | 'ai'
  /** Absent: a video */
  kind?: 'video' | 'photo'
  title: string
  /** A small picture of it, and a small file to preview it (a photo: the small picture) */
  thumb: string; preview: string
  /** The file used (a video: 720p or more; a photo: about 1280 px on its long side) */
  url: string
  width: number; height: number; duration: number
  /** Every tag the library gives it (title: its first three) */
  tags?: string
  /** A photo's credit — Commons: "Author · CC BY-SA 4.0 · Wikimedia Commons"; Unsplash: "Name · Unsplash" — and its page */
  credit?: string
  page?: string
  /** An Unsplash photo: the link that tells Unsplash it was used (their API terms: called when it is placed) */
  track?: string
  /** A Commons photo: its original file (when not too big), for a sharp full-screen crop */
  full?: string
}

/**
 * What counts, by level (2026-12-15: Gemini scores EVERY line 0–3 instead of listing the lines it likes —
 * a list came out different each time it was asked, and Make my clips missed moments the editor's AI
 * B-rolls found in the same clip): the score a line needs to be looked into
 */
export const PICK_HOW: Record<BrollLevel, string> = {
  1: 'Be very strict: a 3 only for a line describing one concrete thing, place or action that a stock video would show perfectly.',
  2: 'Be strict: a 3 only for a line describing a concrete thing, place or action a stock video shows clearly (e.g. "a crowded cinema hall", "rain on a city street", "cooking biryani").',
  3: 'A line describing a concrete thing, place, action or situation a stock video or photo could clearly show (e.g. "a crowded cinema hall", "rain on a city street", "cooking biryani", "an empty shop", "a vegetable market", "robots in a factory", "counting money") gets a 2 or a 3.',
  4: 'A line describing a thing, place, action or situation a stock video could show gets a 2 or a 3 (e.g. "working late at a desk", "a busy street", "counting money"); one whose general idea a picture would still fit gets a 2.',
  5: 'Every thing, place, action or situation described counts, general ones too (e.g. "working late at a desk", "a busy street", "counting money", "travelling", "a film set"): give every line with something a picture can show at least a 1.',
}

/** The score a line needs to become a moment, by level */
export const MIN_SCORE: Record<BrollLevel, number> = { 1: 3, 2: 3, 3: 2, 4: 2, 5: 1 }

// ── Stricter picking (user, 2026-12-14: "Indian mother son bonding" got a monkey with its babies) ──
// Stock searches match words loosely ("indian" finds "Indian Beach, Oregon", an "Indian spot-billed duck",
// the Indian flag), so the videos are sorted before Gemini sees them.
export const ANIMALS = /\b(animals?|monkeys?|macaques?|primates?|apes?|baboons?|gelada|gorillas?|chimpanzees?|kangaroos?|joey|marsupials?|mammals?|wildlife|birds?|chicks?|ducks?|ducklings?|geese|goose|swans?|parrots?|pigeons?|dogs?|puppy|puppies|cats?|kittens?|pets?|sheep|lambs?|goats?|cows?|calf|cattle|buffalo|horses?|donkeys?|camels?|elephants?|lions?|tigers?|bears?|deer|fox|wolves|wolf|rabbits?|squirrels?|fish|insects?|butterfly|butterflies|bees?|spiders?|snakes?)\b/i

export const INDIA = /\b(india|indian|hindu|hindi|telugu|tamil|kannada|malayalam|bengali|punjabi|marathi|gujarati|desi|south asian|sari|saree|lehenga|kurta|sherwani|dhoti|bindi|mehndi|rangoli|diwali|holi|sankranti|pongal|onam|ganesh|tiranga|rupees?|hyderabad|telangana|andhra|chennai|mumbai|delhi|bangalore|bengaluru|kolkata|kerala|goa|varanasi|rajasthan|jaipur|agra|taj mahal|charminar|tirupati|tirumala|kochi|pune|rickshaw|auto-rickshaw|chai|biryani|masala|dosa|idli|bollywood|tollywood)\b/i

// Words that say nothing about what a shot shows ("Indian movie villain" found "India, Varanasi, festival")
export const NOT_A_SUBJECT = new Set('a an the of in on at to for from with and or by is are his her their its man men woman women people person persons guy guys girl girls boy boys young old video videos footage clip shot stock background close closeup view slow motion india indian desi south asian asia'.split(' '))

/** The words of a search or a video's tags, roughly singular (shops → shop, playing → play) */
export function subjectWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 3 && !NOT_A_SUBJECT.has(w))
    .map(w => (w.length > 5 && w.endsWith('ing') ? w.slice(0, -3) : w.length > 4 && w.endsWith('es') && !w.endsWith('ses') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
}

/**
 * Whether a stock video may be shown for a moment: its tags share a real word with the searches (not just
 * "India" or "man"); no animal unless the talk is about one (never animals standing in for people); when
 * the talk is about India, only a video whose tags say it is Indian. A Commons photo was searched for by
 * the thing's own name: it passes (Gemini still looks at it).
 */
export function fitsMoment(c: StockCandidate, m: { queries: string[]; indian?: boolean }): boolean {
  if (c.kind === 'photo') return true
  if (ANIMALS.test(c.title) && !ANIMALS.test(m.queries.join(' '))) return false
  if (m.indian && !INDIA.test(c.title)) return false
  const wanted = new Set(subjectWords(m.queries.join(' ')))
  return subjectWords(c.title).some(w => wanted.has(w))
}

/**
 * Which candidate shows what is said, for each moment — or none. One Gemini call with every
 * candidate's picture. The answer per moment: an index into its candidates, or null.
 */
/** How sure the pick must be, by level (the never-pick rules hold at every level) */
export const CHOOSE_HOW: Record<BrollLevel, string> = {
  1: 'For each moment, pick the ONE candidate that shows exactly what the speaker is talking about — a near-perfect match. Answer null otherwise: when in any doubt, answer null.',
  2: 'For each moment, pick the ONE candidate that clearly shows the point of what the speaker is talking about, as a viewer would expect to see it — not just one word of it. Answer null when none clearly fits: a wrong, generic or random shot is worse than none, so when unsure, answer null.',
  3: 'For each moment, pick the ONE candidate that clearly shows the point of what the speaker is talking about, as a viewer would expect to see it — not just one word of it. Answer null when none clearly fits: a wrong, generic or random shot is worse than none, so when unsure, answer null.',
  4: 'For each moment, pick the ONE candidate that best shows what the speaker is talking about; one that shows its general idea or setting is fine. Answer null when none relates to what is said.',
  5: 'For each moment, pick the ONE candidate that best relates to what the speaker is talking about, its general idea, setting or mood included. Answer null only when no candidate relates to it at all.',
}

/** The grades Gemini gives a pick that each level takes (2026-12-14: grading, not just an index) */
export type Match = 'exact' | 'clear' | 'loose' | 'none'

export const TAKES: Record<BrollLevel, Match[]> = { 1: ['exact'], 2: ['exact', 'clear'], 3: ['exact', 'clear'], 4: ['exact', 'clear', 'loose'], 5: ['exact', 'clear', 'loose'] }

/**
 * One moment's pick with its grade, what a viewer should see there (Gemini's "needs"), and a backup: another
 * candidate that also fits and looks different (used when the pick fails its check or looks like a shot
 * already placed in the clip — 2026-12-15, user: three robot faces in one clip)
 */
export interface GradedPick { pick: number | null; match: Match | null; needs: string; backup?: number | null; backupMatch?: Match | null; pickX?: number | null; backupX?: number | null }

/**
 * The part of a picture the vertical reel shows (0-1 of its width and height): all of a picture as narrow
 * as the reel or narrower, else a full-height 9:16 slice centred on `focusX` (where its subject is, 0 left
 * … 1 right; 2026-12-15, user: "the frame is not adjusted" — the middle slice of two robot heads facing
 * each other is the empty gap between them). The editor's preview and the export both crop to it.
 */
export function verticalView(width: number, height: number, focusX: number | null | undefined = 0.5): { x: number; y: number; w: number; h: number } {
  if (!(width > 0 && height > 0) || width / height <= 9 / 16 + 0.001) return { x: 0, y: 0, w: 1, h: 1 }
  const w = (height * 9 / 16) / width
  const fx = Number.isFinite(focusX) ? Math.max(0, Math.min(1, focusX as number)) : 0.5
  const x = Math.max(0, Math.min(1 - w, fx - w / 2))
  return { x: Math.round(x * 10000) / 10000, y: 0, w: Math.round(w * 10000) / 10000, h: 1 }
}

/** Why a moment got no shot: nothing fit clearly / what fit failed its check / no room left / it looked like a shot already placed */
export type BrollSkip = 'no-match' | 'failed-check' | 'no-room' | 'look-alike'

/** A moment's outcome: the candidate placed and its window (it may have moved later within its words), or why not */
export type BrollOutcome = { pick: number; start_ms: number; end_ms: number; focus_x: number | null } | { pick: null; why: BrollSkip }

export type Window = { start_ms: number; end_ms: number }

export type SelectItem = { start_ms: number; end_ms: number; match: Match | null; priority?: number; room_end_ms?: number; look?: string }

/** Two pictures of the same kind (2026-12-15, user: three robot faces in one clip): the same first subject word, or two in common */
export function looksAlike(a: string, b: string): boolean {
  const x = subjectWords(a).slice(0, 4), y = subjectWords(b).slice(0, 4)
  if (!x.length || !y.length) return false
  return x[0] === y[0] || x.filter(w => y.includes(w)).length >= 2
}

/**
 * Which picks are placed, and where: the best first — exact before clear before loose, then the higher
 * score, then the earlier — each only if it stays apartMs from every one placed (one too close moves later
 * within its own words when they leave 1.5 s: room_end_ms), does not look like one placed (look: its tags),
 * keeps the B-roll within the level's share of the clip (the speaker on screen for the rest), and does not
 * pass the level's number. `adjust`: the caller's own check of a window (the worker's: not over a frame),
 * which may trim it, or null to refuse it.
 */
export function selectBroll(items: Array<SelectItem | null>, clipMs: number, level: BrollLevel = BROLL_LEVEL_DEFAULT,
  adjust?: (w: Window) => Window | null): Array<Window | Exclude<BrollSkip, 'failed-check'>> {
  const { max, apartMs, share } = LEVELS[level]
  const rank = (m: Match | null) => (m === 'exact' ? 0 : m === 'clear' ? 1 : m === 'loose' ? 2 : 9)
  const ok = (x: SelectItem | null): x is SelectItem => !!x?.match && TAKES[level].includes(x.match)
  const out: Array<Window | Exclude<BrollSkip, 'failed-check'>> = items.map(() => 'no-match')
  const order = items.map((_, i) => i).filter(i => ok(items[i]))
    .sort((a, b) => rank(items[a]!.match) - rank(items[b]!.match) || (items[b]!.priority ?? 2) - (items[a]!.priority ?? 2) || items[a]!.start_ms - items[b]!.start_ms)
  const placed: Array<{ w: Window; look?: string }> = []
  let used = 0
  const free = (w: Window) => placed.every(p => w.start_ms >= p.w.end_ms + apartMs || p.w.start_ms >= w.end_ms + apartMs)
  const checkW = (w: Window | null) => {
    const v = w && adjust ? adjust(w) : w
    return v && v.end_ms - v.start_ms >= MIN_MS && free(v) ? v : null
  }
  for (const i of order) {
    const x = items[i]!
    if (x.look && placed.some(p => p.look && looksAlike(p.look, x.look!))) { out[i] = 'look-alike'; continue }
    if (placed.length >= max) { out[i] = 'no-room'; continue }
    const len = x.end_ms - x.start_ms
    let w = checkW({ start_ms: x.start_ms, end_ms: x.end_ms })
    // too close to one placed: later within its own words, right after the gap
    for (const s of placed.map(p => p.w.end_ms + apartMs).filter(s => s > x.start_ms).sort((a, b) => a - b)) {
      if (w) break
      const end = Math.min(s + len, s + MAX_MS, x.room_end_ms ?? x.end_ms)
      w = checkW({ start_ms: Math.round(s), end_ms: Math.round(end) })
    }
    if (!w || used + (w.end_ms - w.start_ms) > share * clipMs) { out[i] = 'no-room'; continue }
    placed.push({ w, look: x.look })
    used += w.end_ms - w.start_ms
    out[i] = w
  }
  return out
}

/**
 * The file used for a stock video: the smallest of 1080p or more, else the smallest of 720p or more
 * (2026-12-15: a wide 1280x720 file cut to the vertical reel is a 405x720 slice enlarged 2.7x; at 1080p 1.8x)
 */
export function sharpest<F extends { width: number; height: number }>(files: F[]): F | undefined {
  const by = (min: number) => files.filter(f => Math.min(f.width, f.height) >= min).sort((a, b) => a.width * a.height - b.width * b.height)[0]
  return by(1080) ?? by(720)
}

// (2026-12-28 paid test: from the Railway worker every Commons call came back "too busy" while the same call
// from a PC worked: Wikimedia's User-Agent policy asks for a way to reach the app — its site — or it limits cloud servers)
export const COMMONS_HEADERS = { 'User-Agent': 'Shortcut/1.0 (https://shortcutapp.in; reel editor B-roll stock photo search)' }

export const COMMONS_W = 1280, COMMONS_THUMB_W = 500

/** The picture's short side at least this (cropped to the 9:16 reel) */
export const COMMONS_MIN_PX = 900

/** The original file is used for a full-screen photo up to this size (bigger: the 1280 px copy) */
export const FULL_MAX_BYTES = 20 * 1024 * 1024

/**
 * Public domain, CC0 and CC BY (any version): free to use commercially, with a credit. CC BY-SA left out
 * (user, 2026-12-27): a photo cropped into a video is changed, and share-alike would then ask the clip to be
 * shared under the same terms.
 */
export function freeLicence(name: string): boolean {
  const l = name.trim().toLowerCase()
  return /^(public domain|pd(-[a-z0-9-]+)?|cc0( 1\.0)?|cc[ -]by( \d(\.\d)?)?( [a-z]{2,4})?)$/.test(l)
}

/** Text of a bit of a file page's HTML (the author is a link, often) */
export const plainText = (html: string) => html.replace(/<[^>]*>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim()

export type CommonsPage = {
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

export type UnsplashPhoto = {
  id: string; width: number; height: number; description?: string | null; alt_description?: string | null
  premium?: boolean; plus?: boolean; sponsorship?: unknown; tags?: Array<{ title?: string }>
  urls?: { raw?: string }; links?: { html?: string; download_location?: string }; user?: { name?: string }
}

/** The reel's size: what an Unsplash photo is cut to */
export const REEL_W_PX = 1080, REEL_H_PX = 1920

/** The cut of an Unsplash picture: its raw URL with the size asked of images.unsplash.com */
export function unsplashCut(raw: string, w: number, h: number): string {
  const u = new URL(raw)
  for (const [k, v] of Object.entries({ w: String(w), h: String(h), fit: 'crop', crop: 'entropy', fm: 'jpg', q: '85' })) u.searchParams.set(k, v)
  return u.toString()
}

/** An Unsplash result as a candidate, or null when it can't be used (paid or sponsored, too small, a panorama, not their picture host) */
export function unsplashPhoto(p: UnsplashPhoto): StockCandidate | null {
  if (!p?.id || !/^[A-Za-z0-9_-]{1,32}$/.test(p.id) || p.premium || p.plus || p.sponsorship || !p.urls?.raw) return null
  try { if (new URL(p.urls.raw).hostname !== 'images.unsplash.com') return null } catch { return null }
  // filled into the reel with at most 1.5× enlarging, and not a panorama
  if (!p.width || !p.height || Math.max(REEL_W_PX / p.width, REEL_H_PX / p.height) > 1.5) return null
  if (Math.max(p.width / p.height, p.height / p.width) > 2.2) return null
  const words = [p.alt_description, p.description, ...(p.tags ?? []).map(t => t.title)].filter(Boolean) as string[]
  const name = (p.user?.name ?? '').trim().slice(0, 80)
  return {
    ref: `unsplash:${p.id}`, provider: 'unsplash', kind: 'photo',
    title: [...new Set(words.map(w => w.trim()))].join(', ').slice(0, 120) || 'Photo',
    thumb: unsplashCut(p.urls.raw, 360, 640), preview: '', url: unsplashCut(p.urls.raw, REEL_W_PX, REEL_H_PX),
    width: REEL_W_PX, height: REEL_H_PX, duration: 0,
    credit: [name, 'Unsplash'].filter(Boolean).join(' · '),
    ...(p.links?.html ? { page: `${p.links.html}?utm_source=shortcut&utm_medium=referral` } : {}),
    ...(p.links?.download_location ? { track: p.links.download_location } : {}),
  }
}

/**
 * Where a full-screen photo B-roll is kept: the user's photos (overlays/<user>/, so Media ▸ Import
 * shows it), "<ref>--<safe name>-reel.jpg" — the same name from the worker and the website, so one copy
 * serves Make my clips and the editor
 */
export function photoKey(userId: string, c: Pick<StockCandidate, 'ref' | 'title'>): string {
  const safe = (t: string) => t.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80)
  const library = c.ref.startsWith('unsplash:') ? 'Unsplash' : 'Wikimedia'
  const name = safe(`${library} ${(c.title || 'photo').split(',').slice(0, 3).join(' ')}`).slice(0, 60) || library
  return `overlays/${userId}/${c.ref.replace(/:/g, '-')}--${name}-reel.jpg`
}
