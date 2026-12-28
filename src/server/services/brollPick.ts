/**
 * B-roll picking — what a clip should show and from where. Shared word for word by the worker
 * (Make my clips, AI Edit: shortcut-b src/lib/brollPick.ts) and the website (the editor's AI B-rolls
 * ▸ Get B-rolls: shortcut-f src/server/services/brollPick.ts); only the two import lines differ.
 * Keep them in step.
 *
 * Picking (a wrong shot is worse than none):
 *   1. Gemini reads the clip's lines and marks every moment a picture could show (no fixed number since
 *      2026-12-15; levels 1–2 keep 1 and 2), each with 2–3 English searches, a priority, whether the talk
 *      there is about India, and — when it names one Indian place, festival, dish or dance — the English
 *      Wikipedia article for it ("Charminar", "Rangoli"), for a real photo.
 *   2. Each moment gets up to CANDIDATES stock videos from those searches (2026-12-14, stricter: no
 *      animals unless the talk is about them; for Indian talk only videos tagged as Indian) and, for a
 *      named Indian thing, up to PHOTO_CANDIDATES real photos of it from Wikimedia Commons (Pixabay has
 *      almost none of Hyderabad, Tirupati, Sankranti…; user 2026-12-14: "add commons photos for regional
 *      moments").
 *   3. Gemini looks at every candidate's picture (4 moments a call) and picks the one that shows what is
 *      said — or none — grading it; the best picks are checked (a video watched) and placed with the
 *      speaker on screen for most of the clip and room between shots (chooseAndVerify).
 *
 * Stock: Pixabay with PIXABAY_API_KEY (users are shown the videos are from Pixabay; searches cached
 * 24 h as its API terms ask), Pexels too when PEXELS_API_KEY is set, and Coverr with COVERR_API_KEY
 * (2026-12-15, user: "whichever free api is there use them") — for each moment's first search only, as
 * its key allows ~50 searches an hour shared with the editor's stock panel. All free for commercial use.
 * Wikimedia Commons needs no key (a User-Agent; it often answers "too busy": tried again, then skipped).
 * Photos: every free licence (public domain, CC0, CC BY, CC BY-SA — user 2026-12-14), each with its credit.
 * Photos for talk about India: Unsplash with UNSPLASH_ACCESS_KEY (2026-12-15), free ones only, cut to the
 * reel by Unsplash, credited "Name · Unsplash" in the post caption.
 * Env: BROLL_PHOTOS=off leaves Commons and Unsplash out. PEXELS_API_URL / PIXABAY_API_URL / COVERR_API_URL /
 * COMMONS_API_URL / UNSPLASH_API_URL only for testing.
 */
import { buildLines, type FinderWord } from './clipFinder'
import { askGemini, type GeminiPart } from '@/lib/gemini'

const MIN_MS = 1500, MAX_MS = 3000
const HOOK_MS = 3000       // never over the hook at the start…
const TAIL_MS = 2000       // …or the last 2 s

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
const LEVELS: Record<BrollLevel, { max: number; apartMs: number; share: number }> = {
  1: { max: 1, apartMs: 10000, share: 0.15 },
  2: { max: 2, apartMs: 7000, share: 0.25 },
  3: { max: Infinity, apartMs: 3000, share: 0.4 },
  4: { max: Infinity, apartMs: 2500, share: 0.5 },
  5: { max: Infinity, apartMs: 2000, share: 0.6 },
}
/** Moments looked into for a clip with no fixed number: one per 5 s of clip, at most this many */
const MOMENTS_MAX = 12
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
  /** A photo's credit — Commons: "Author · CC BY-SA 4.0 · Wikimedia Commons"; Unsplash: "Name · Unsplash" — and its page */
  credit?: string
  page?: string
  /** An Unsplash photo: the link that tells Unsplash it was used (their API terms: called when it is placed) */
  track?: string
  /** A Commons photo: its original file (when not too big), for a sharp full-screen crop */
  full?: string
}

export const brollPhotosOn = () => process.env.BROLL_PHOTOS !== 'off'

/**
 * The moments in the clip (clip-relative ms) where a stock shot of what is being described would help,
 * each with English searches and a priority — candidates: chooseAndVerify decides which get a shot.
 * Gemini reads the clip's lines once; moments are held to 1.5–3 s, kept out of the first 3 s and last
 * 2 s, never overlapping (apartMs apart where the line leaves room). Levels 1–2: up to 3× their number
 * (so a pick that fails its check can be replaced); higher: one per 5 s of clip, at most MOMENTS_MAX,
 * the highest priority kept.
 */
/** Another AI for the B-roll asks (AI Edit sends them to Claude); missing = Gemini */
export type BrollAsk = (input: string | GeminiPart[], opts: { json: true; temperature: number }) => Promise<string>

/**
 * What counts, by level (2026-12-15: Gemini scores EVERY line 0–3 instead of listing the lines it likes —
 * a list came out different each time it was asked, and Make my clips missed moments the editor's AI
 * B-rolls found in the same clip): the score a line needs to be looked into
 */
const PICK_HOW: Record<BrollLevel, string> = {
  1: 'Be very strict: a 3 only for a line describing one concrete thing, place or action that a stock video would show perfectly.',
  2: 'Be strict: a 3 only for a line describing a concrete thing, place or action a stock video shows clearly (e.g. "a crowded cinema hall", "rain on a city street", "cooking biryani").',
  3: 'A line describing a concrete thing, place, action or situation a stock video or photo could clearly show (e.g. "a crowded cinema hall", "rain on a city street", "cooking biryani", "an empty shop", "a vegetable market", "robots in a factory", "counting money") gets a 2 or a 3.',
  4: 'A line describing a thing, place, action or situation a stock video could show gets a 2 or a 3 (e.g. "working late at a desk", "a busy street", "counting money"); one whose general idea a picture would still fit gets a 2.',
  5: 'Every thing, place, action or situation described counts, general ones too (e.g. "working late at a desk", "a busy street", "counting money", "travelling", "a film set"): give every line with something a picture can show at least a 1.',
}
/** The score a line needs to become a moment, by level */
const MIN_SCORE: Record<BrollLevel, number> = { 1: 3, 2: 3, 3: 2, 4: 2, 5: 1 }

export async function pickBrollMoments(words: FinderWord[], clipStart: number, clipEnd: number, ask: BrollAsk = askGemini, level: BrollLevel = BROLL_LEVEL_DEFAULT): Promise<BrollMoment[]> {
  const { max, apartMs } = LEVELS[level]
  const lines = buildLines(words.filter(w => w.start_ms >= clipStart && w.end_ms <= clipEnd))
  if (lines.length < 2) return []
  const text = lines.map(l => `L${l.index} [${((l.start_ms - clipStart) / 1000).toFixed(1)}s] ${l.text}`).join('\n')
  const prompt = `You add B-roll (short stock video shots) to a vertical clip. The speech can be Telugu, Hindi, Tamil or another Indian language mixed with English.

Clip lines (L<number> [seconds from clip start] text):
${text}

Score EVERY line, L${lines[0].index} to L${lines[lines.length - 1].index}, by how much a stock picture of what is said there would help:
- 0: nothing a picture can show, or a line to skip (below)
- 1: a picture would help only a little
- 2: a picture of it would help
- 3: the line paints a clear scene that a picture shows well
${PICK_HOW[level]} Most talk has something a picture can show every 8-15 seconds — a product, a place, an object, an activity, a crowd, a screen, a machine — so look at each line on its own.
Score 0: lines where the speaker's own face or reaction matters (a joke's punchline, strong emotion, a direct address to the viewer), anything about a specific real person, talk about a film, show or story — its characters, scenes, actors or how someone acted (stock footage cannot show that film) — and lines about people's feelings, relationships or the speaker's own life (a mother and son, friendship, love, a struggle): footage of strangers looks random there.
For every line scored 1 or more, also give:
- "queries": 2 or 3 short English stock-footage searches (2-4 words each), the most exact first, then a broader one. Talk about a brand's product (an iPhone, a Galaxy phone, a MacBook, a Tesla) is fine, but search for the plain thing, never the brand: "smartphone in hand", "phone camera close up", "computer chip", "laptop on desk", "electric car". When the talk is about India or an Indian place, food, festival or custom, say so in the search (e.g. "Hyderabad street traffic", "Indian wedding dance").
- "indian": true when what would be shown is Indian (Indian people, an Indian place, food, festival or custom), else false.
- "photo": only when the line names or clearly describes ONE specific Indian place, landmark, temple, festival, dish, dance or craft: the title of its English Wikipedia article, spelled the way Wikipedia spells it (e.g. "Charminar", "Venkateswara Temple, Tirumala", "Makar Sankranti", "Hyderabadi biryani", "Kuchipudi", "Rangoli" for muggulu/kolam, "Bathukamma"). Leave it out otherwise, and never a person's name.
- "end_line": the last line of the same scene, when it goes on into the next line(s); else the line itself.
Return ONLY JSON, one entry per line, in order: [{"line": 0, "score": 0}, {"line": 1, "score": 3, "end_line": 1, "queries": ["...", "..."], "indian": false}, ...]`

  const out = await ask(prompt, { json: true, temperature: 0 })
  const match = out.match(/\[[\s\S]*\]/)
  if (!match) return []
  const raw = (JSON.parse(match[0]) as Array<{ line?: number; start_line?: number; end_line?: number; score?: unknown; priority?: unknown; queries?: unknown; query?: unknown; indian?: unknown; photo?: unknown }>)
    .map(r => {
      // (the score; an older answer's "priority", or 2 for an entry with neither)
      const sc = Math.round(Number(r.score ?? r.priority ?? 2))
      return { ...r, first: Number(r.line ?? r.start_line), score: Number.isFinite(sc) ? Math.max(0, Math.min(3, sc)) : 2 }
    })
    .filter(r => r.score >= MIN_SCORE[level])
  const dur = clipEnd - clipStart
  const moments: BrollMoment[] = []
  // over its own words for at least 1.5 s (a line said in the hook is not shown over the next one's words)
  const fits = (start: number, saidEnd: number) => {
    const end = Math.min(start + MAX_MS, Math.max(start + MIN_MS, saidEnd), dur - TAIL_MS)
    return end - start >= MIN_MS && Math.min(end, saidEnd) - start >= MIN_MS ? end : null
  }
  // in the order they are said; a shot too close to the one before starts later within its own line
  // (2026-12-14) — or, when its line leaves no room for that, right after it (the final choice keeps one)
  raw.sort((x, y) => x.first - y.first)
  for (const r of raw) {
    const a = lines[r.first], b = lines[Number(r.end_line ?? r.first)] ?? a
    const list = Array.isArray(r.queries) ? r.queries : [r.query]
    const queries = [...new Set(list.filter((q): q is string => typeof q === 'string').map(q => q.trim().slice(0, 60)).filter(Boolean))].slice(0, 3)
    if (!a || !b || b.index < a.index || !queries.length) continue
    const saidEnd = b.end_ms - clipStart
    const from = Math.max(HOOK_MS, a.start_ms - clipStart)
    const spaced = Math.max(from, ...moments.map(m => m.end_ms + apartMs))
    const after = Math.max(from, ...moments.map(m => m.end_ms))
    const start = fits(spaced, saidEnd) !== null ? spaced : after
    const end = fits(start, saidEnd)
    if (end === null) continue
    const said = lines.slice(a.index, b.index + 1).map(l => l.text).join(' ').slice(0, 300)
    const photo = typeof r.photo === 'string' ? r.photo.trim().slice(0, 40) : ''
    moments.push({
      start_ms: Math.round(start), end_ms: Math.round(end), queries, said, indian: r.indian === true, ...(photo ? { photo } : {}),
      priority: Math.max(1, r.score), room_end_ms: Math.round(Math.min(saidEnd, dur - TAIL_MS)),
    })
  }
  const cap = Number.isFinite(max) ? max * 3 : Math.min(MOMENTS_MAX, Math.max(2, Math.ceil(dur / 5000)))
  // too many: the highest score, then the earliest
  const kept = moments.length <= cap ? moments
    : [...moments].sort((x, y) => (y.priority ?? 2) - (x.priority ?? 2) || x.start_ms - y.start_ms).slice(0, cap)
  return kept.sort((x, y) => x.start_ms - y.start_ms)
}

// ── Stricter picking (user, 2026-12-14: "Indian mother son bonding" got a monkey with its babies) ──
// Stock searches match words loosely ("indian" finds "Indian Beach, Oregon", an "Indian spot-billed duck",
// the Indian flag), so the videos are sorted before Gemini sees them.
const ANIMALS = /\b(animals?|monkeys?|macaques?|primates?|apes?|baboons?|gelada|gorillas?|chimpanzees?|kangaroos?|joey|marsupials?|mammals?|wildlife|birds?|chicks?|ducks?|ducklings?|geese|goose|swans?|parrots?|pigeons?|dogs?|puppy|puppies|cats?|kittens?|pets?|sheep|lambs?|goats?|cows?|calf|cattle|buffalo|horses?|donkeys?|camels?|elephants?|lions?|tigers?|bears?|deer|fox|wolves|wolf|rabbits?|squirrels?|fish|insects?|butterfly|butterflies|bees?|spiders?|snakes?)\b/i
const INDIA = /\b(india|indian|hindu|hindi|telugu|tamil|kannada|malayalam|bengali|punjabi|marathi|gujarati|desi|south asian|sari|saree|lehenga|kurta|sherwani|dhoti|bindi|mehndi|rangoli|diwali|holi|sankranti|pongal|onam|ganesh|tiranga|rupees?|hyderabad|telangana|andhra|chennai|mumbai|delhi|bangalore|bengaluru|kolkata|kerala|goa|varanasi|rajasthan|jaipur|agra|taj mahal|charminar|tirupati|tirumala|kochi|pune|rickshaw|auto-rickshaw|chai|biryani|masala|dosa|idli|bollywood|tollywood)\b/i

// Words that say nothing about what a shot shows ("Indian movie villain" found "India, Varanasi, festival")
const NOT_A_SUBJECT = new Set('a an the of in on at to for from with and or by is are his her their its man men woman women people person persons guy guys girl girls boy boys young old video videos footage clip shot stock background close closeup view slow motion india indian desi south asian asia'.split(' '))
/** The words of a search or a video's tags, roughly singular (shops → shop, playing → play) */
function subjectWords(text: string): string[] {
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
 * Candidates for a moment: up to CANDIDATES stock videos — the searches' results taken in turn (the
 * first search's best, the second's best, …), each video once, Pixabay first, then Pexels and Coverr
 * (the first search only) when they are set up, only those that fit the moment (fitsMoment) — then, when
 * the moment names one Indian place, festival, dish or dance, up to PHOTO_CANDIDATES Wikimedia Commons
 * photos of it, and, when the talk is about India (where stock videos rarely look Indian), up to
 * PHOTO_CANDIDATES Unsplash photos for its first search (UNSPLASH_ACCESS_KEY; 2026-12-15).
 */
export async function searchCandidates(queries: string[], m: { indian?: boolean; photo?: string } = {}): Promise<StockCandidate[]> {
  const [lists, photos, unsplash] = await Promise.all([
    Promise.all(queries.flatMap((q, qi) => [
      ...(process.env.PIXABAY_API_KEY ? [searchPixabay(q).catch(() => [])] : []),
      ...(process.env.PEXELS_API_KEY ? [searchPexels(q).catch(() => [])] : []),
      ...(process.env.COVERR_API_KEY && qi === 0 ? [searchCoverr(q).catch(() => [])] : []),
    ])),
    m.photo && brollPhotosOn() ? searchCommonsPhotos(m.photo).catch(() => []) : Promise.resolve([]),
    m.indian && queries[0] && brollPhotosOn() && process.env.UNSPLASH_ACCESS_KEY ? searchUnsplashPhotos(queries[0]).catch(() => []) : Promise.resolve([]),
  ])
  const out: StockCandidate[] = []
  for (let k = 0; out.length < CANDIDATES && lists.some(l => l.length > k); k++) {
    for (const l of lists) {
      const c = l[k]
      if (c && !out.some(o => o.ref === c.ref) && out.length < CANDIDATES && fitsMoment(c, { queries, indian: m.indian })) out.push(c)
    }
  }
  return [...out, ...photos.slice(0, PHOTO_CANDIDATES), ...unsplash.slice(0, PHOTO_CANDIDATES)]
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

/** The grades Gemini gives a pick that each level takes (2026-12-14: grading, not just an index) */
type Match = 'exact' | 'clear' | 'loose' | 'none'
const TAKES: Record<BrollLevel, Match[]> = { 1: ['exact'], 2: ['exact', 'clear'], 3: ['exact', 'clear'], 4: ['exact', 'clear', 'loose'], 5: ['exact', 'clear', 'loose'] }

type ChooseMoment = { said: string; queries: string[]; indian?: boolean; photo?: string; candidates: StockCandidate[] }
/**
 * One moment's pick with its grade, what a viewer should see there (Gemini's "needs"), and a backup: another
 * candidate that also fits and looks different (used when the pick fails its check or looks like a shot
 * already placed in the clip — 2026-12-15, user: three robot faces in one clip)
 */
export interface GradedPick { pick: number | null; match: Match | null; needs: string; backup?: number | null; backupMatch?: Match | null; pickX?: number | null; backupX?: number | null }

export async function chooseBroll(moments: ChooseMoment[], ask: BrollAsk = askGemini, level: BrollLevel = BROLL_LEVEL_DEFAULT): Promise<Array<number | null>> {
  return (await gradeBroll(moments, ask, level)).map(g => g.pick)
}

/** chooseBroll's answer with the grade and "needs" of each pick (one Gemini call) */
export async function gradeBroll(moments: ChooseMoment[], ask: BrollAsk = askGemini, level: BrollLevel = BROLL_LEVEL_DEFAULT): Promise<GradedPick[]> {
  const parts: GeminiPart[] = []
  const shown: number[][] = []
  for (const [mi, m] of moments.entries()) {
    parts.push({ text: `Moment M${mi + 1}. The speaker says (may be Telugu/Hindi/Tamil mixed with English): "${m.said}"\nSearched for: ${[...m.queries, ...(m.photo ? [m.photo] : [])].join(' / ')}\nAbout India: ${m.indian ? 'yes' : 'no'}` })
    const ok: number[] = []
    for (const [ci, c] of m.candidates.entries()) {
      const img = await thumbnail(c.thumb)
      if (!img) continue
      parts.push({ text: c.kind !== 'photo'
        ? `M${mi + 1} candidate C${ci + 1} (a stock VIDEO, tagged: ${c.title})`
        : c.provider === 'unsplash'
          ? `M${mi + 1} candidate C${ci + 1} (a stock PHOTO, described: ${c.title})`
          : `M${mi + 1} candidate C${ci + 1} (a real PHOTO from Wikimedia Commons, file "${c.title}")` })
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: img } })
      ok.push(ci)
    }
    shown.push(ok)
  }
  if (!shown.some(s => s.length)) return moments.map(() => ({ pick: null, match: null, needs: '', backup: null, backupMatch: null }))
  parts.push({ text: `Each candidate picture is the first frame of a stock VIDEO, or a real PHOTO. It would fill the whole vertical video (cropped to its middle) for 2-3 seconds while the speaker, unseen, says the words of its moment.
${CHOOSE_HOW[level]}
Never pick:
- an animal, unless the speaker is talking about that animal (animals or objects never stand in for people: a monkey with its baby is not "a mother and son")
- a picture whose main subject is a person's face (it would look like someone in the video), text or logos as the main subject, a map, a diagram or a drawing
- a cartoon, flat drawing, clip-art or flat animated illustration (2026-12-15: animated robot arms on a drawn conveyor got in) — real footage or a realistic 3D render is fine
- a product with another brand's logo or name clearly visible (a generic phone, laptop or car is fine)
- when the moment is about India: anything that does not clearly look Indian (Western people, families, offices, homes or streets are wrong)
- anything unsafe for work.
When a PHOTO shows the exact place, landmark, festival, dish or dance the speaker names, prefer it to a generic video.
For each moment, in this order:
- "needs": what a viewer should see while hearing these words (a few words)
- "sees": what the picture you would pick really shows — from the picture itself, not its tags (a few words)
- "match": "exact" (the very thing said), "clear" (clearly the point of what is said), "loose" (only its general idea, setting or mood) or "none" (nothing relates, or it shows something else)
- "pick": that candidate, or null
- "backup": another candidate that also fits and LOOKS DIFFERENT from the pick (a different subject or setting, not the same kind of picture again), or null; "backup_match": its grade, as "match"
- "pick_x" / "backup_x": where the main subject of that picture is, from 0 (left edge) to 1 (right edge) — only a vertical slice of a wide picture is shown, and it goes there
Be honest in "match": a festival crowd is not a film villain, a busy street is not an empty shop.
Return ONLY JSON: [{"moment": "M1", "needs": "...", "sees": "...", "match": "clear", "pick": "C2", "pick_x": 0.4, "backup": "C4", "backup_match": "clear", "backup_x": 0.6}, {"moment": "M2", "needs": "...", "sees": "...", "match": "none", "pick": null, "backup": null}, ...], one entry per moment.` })
  const out = await ask(parts, { json: true, temperature: 0 })
  const match = out.match(/\[[\s\S]*\]/)
  const raw = match ? (JSON.parse(match[0]) as Array<{ moment?: unknown; pick?: unknown; match?: unknown; needs?: unknown; backup?: unknown; backup_match?: unknown; pick_x?: unknown; backup_x?: unknown }>) : []
  const at01 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null)
  return moments.map((_, mi) => {
    const r = raw.find(x => String(x.moment ?? '').replace(/\D/g, '') === String(mi + 1))
    // a pick with no grade, or one this level does not take, is left out
    const taken = (c: unknown, g: unknown): { ci: number; grade: Match } | null => {
      const ci = typeof c === 'string' ? Number(c.replace(/\D/g, '')) - 1 : NaN
      const grade = typeof g === 'string' ? g.trim().toLowerCase() as Match : null
      return grade && TAKES[level].includes(grade) && Number.isInteger(ci) && shown[mi].includes(ci) ? { ci, grade } : null
    }
    const pick = taken(r?.pick, r?.match)
    const backup = pick ? taken(r?.backup, r?.backup_match) : null
    return {
      pick: pick?.ci ?? null, match: pick?.grade ?? null, needs: typeof r?.needs === 'string' ? r.needs.slice(0, 120) : '',
      backup: backup && backup.ci !== pick!.ci ? backup.ci : null, backupMatch: backup && backup.ci !== pick!.ci ? backup.grade : null,
      pickX: pick ? at01(r?.pick_x) : null, backupX: backup ? at01(r?.backup_x) : null,
    }
  })
}

// ── Checked before it is placed (user, 2026-12-15: "look into the broll and then after verification only
// place the broll") ────────────────────────────────────────────────────────────────────────────────────
// The chooser sees a stock video's first frame only, and a video can turn into something else after it:
// a chosen video is watched (its small preview file, to Gemini) before it is placed. A photo was already
// judged from the picture that is shown. Anything that can't be checked is not placed.

/** Biggest preview file sent to be watched */
const WATCH_MAX_BYTES = 12 * 1024 * 1024
/** Gemini, watching a video (AI Edit's other AI can't): the asker, for tests */
export type BrollWatch = (input: GeminiPart[], opts: { json: true; temperature: number }) => Promise<string>

/**
 * Whether a chosen stock video, watched, really shows what the moment needs — in the vertical slice a
 * viewer sees of a wide video (2026-12-15) — and where to put that slice (`focusX`: its subject, 0 left …
 * 1 right). Not ok when it can't be checked.
 */
export async function verifyVideo(m: { said: string; indian?: boolean }, c: StockCandidate, needs: string, watch: BrollWatch = askGemini): Promise<{ ok: boolean; focusX: number | null }> {
  try {
    const res = await fetch(c.preview || c.url, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`preview ${res.status}`)
    const body = Buffer.from(await res.arrayBuffer())
    if (!body.length || body.length > WATCH_MAX_BYTES) throw new Error(`preview of ${body.length} bytes`)
    const wide = c.width > 0 && c.height > 0 && c.width / c.height > 9 / 16 + 0.001
    const slice = wide ? Math.round(verticalView(c.width, c.height).w * 100) : 100
    const out = await watch([
      { text: `A vertical clip shows this stock video full screen for 2-3 seconds (its first 3 seconds) while the speaker, unseen, says (may be Telugu/Hindi/Tamil mixed with English): "${m.said}"
A viewer should see: ${needs || 'what the speaker is talking about'}.${m.indian ? '\nThe talk is about India: what is shown must clearly look Indian.' : ''}${wide ? `
The clip is vertical and this video is wide: only a full-height slice ${slice}% of its width is shown, placed where you say the main subject is.` : ''}
Watch the video. Does its first 3 seconds clearly show that${wide ? ', in that slice' : ''}, all the way through — not something else, not a cut to another scene, no animal standing in for people, no person's face as the main subject, no text or logos as the main subject, not a cartoon, flat drawing, clip-art or flat animated illustration (real footage or a realistic 3D render is fine), nothing unsafe?${wide ? ' When the thing to show is spread across the frame (two heads far apart, a wide scene) so no such slice shows it, it does not fit.' : ''}
Return ONLY JSON: {"shows": "what the video really shows (a few words)", "subject_x": 0.5, "fits": true} — "subject_x": where the main subject is in its first 3 seconds, from 0 (left edge) to 1 (right edge).` },
      { inlineData: { mimeType: 'video/mp4', data: body.toString('base64') } },
    ], { json: true, temperature: 0 })
    const j = out.match(/\{[\s\S]*\}/)
    const r = j ? JSON.parse(j[0]) as { fits?: unknown; subject_x?: unknown } : {}
    const fx = typeof r.subject_x === 'number' && Number.isFinite(r.subject_x) ? Math.max(0, Math.min(1, r.subject_x)) : null
    return { ok: r.fits === true, focusX: fx }
  } catch (e) {
    console.warn(`[broll] ${c.ref} could not be checked, not placed:`, e instanceof Error ? e.message : e)
    return { ok: false, focusX: null }
  }
}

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
type Window = { start_ms: number; end_ms: number }
type SelectItem = { start_ms: number; end_ms: number; match: Match | null; priority?: number; room_end_ms?: number; look?: string }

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

/** Moments graded per call (each with up to a dozen pictures) */
const GRADE_BATCH = 4

/**
 * What is placed, per moment (clip-relative windows; the reason when nothing is). Each moment's candidates
 * are graded (Gemini looks at their pictures, 4 moments a call): a pick and a backup that looks different.
 * The best that would be placed (selectBroll) are checked — a video is watched (verifyVideo); one that
 * fails, or looks like a shot already placed, gives way to its backup — until what would be placed has all
 * passed. `clipMs`: the clip's length; `adjust`: the caller's own check of a window (selectBroll).
 */
export async function chooseAndVerify(moments: Array<ChooseMoment & { start_ms: number; end_ms: number; priority?: number; room_end_ms?: number }>, clipMs: number,
  ask: BrollAsk = askGemini, level: BrollLevel = BROLL_LEVEL_DEFAULT, watch: BrollWatch = askGemini,
  adjust?: (w: Window) => Window | null): Promise<BrollOutcome[]> {
  const batches: number[][] = []
  for (let i = 0; i < moments.length; i += GRADE_BATCH) batches.push(moments.slice(i, i + GRADE_BATCH).map((_, k) => i + k))
  const graded: GradedPick[] = new Array(moments.length)
  await Promise.all(batches.map(async b => {
    const got = await gradeBroll(b.map(i => moments[i]), ask, level).catch(e => {
      console.warn('[broll] grading failed for', b.length, 'moments:', e instanceof Error ? e.message : e)
      return b.map((): GradedPick => ({ pick: null, match: null, needs: '' }))
    })
    b.forEach((i, k) => { graded[i] = got[k] })
  }))
  // each moment's options: its pick, then its backup
  const opts = graded.map(g => [
    ...(g.pick !== null && g.match ? [{ ci: g.pick, match: g.match, x: g.pickX ?? null }] : []),
    ...(g.backup != null && g.backupMatch ? [{ ci: g.backup, match: g.backupMatch, x: g.backupX ?? null }] : []),
  ])
  // where each checked option's subject is (a watched video: what the watch said; a photo: the grading's)
  const focus = new Map<string, number | null>()
  const at = moments.map(() => 0)
  const failed = moments.map(() => false)
  const passed = new Map<string, boolean>()
  let res: ReturnType<typeof selectBroll> = []
  for (let round = 0; round < 8; round++) {
    res = selectBroll(moments.map((m, i) => {
      const o = opts[i][at[i]]
      return o ? { start_ms: m.start_ms, end_ms: m.end_ms, room_end_ms: m.room_end_ms, priority: m.priority, match: o.match, look: m.candidates[o.ci]?.title } : null
    }), clipMs, level, adjust)
    let changed = false
    // a look-alike tries its backup
    res.forEach((r, i) => { if (r === 'look-alike' && at[i] + 1 < opts[i].length) { at[i]++; changed = true } })
    // what would be placed is checked (a video watched); one that fails tries its backup
    const todo = res.flatMap((r, i) => (typeof r === 'object' && !passed.has(`${i}:${at[i]}`) ? [i] : []))
    await Promise.all(todo.map(async i => {
      const c = moments[i].candidates[opts[i][at[i]].ci]
      const v = c.kind === 'photo' ? { ok: true, focusX: opts[i][at[i]].x } : await verifyVideo(moments[i], c, graded[i].needs, watch)
      const ok = v.ok
      focus.set(`${i}:${at[i]}`, v.focusX ?? opts[i][at[i]].x)
      passed.set(`${i}:${at[i]}`, ok)
      if (!ok) {
        console.log(`[broll] "${moments[i].queries[0]}": ${c.ref} did not pass its check${at[i] + 1 < opts[i].length ? ', trying its backup' : ''}`)
        failed[i] = true
        at[i]++
        changed = true
      }
    }))
    if (!changed) break
  }
  return res.map((r, i): BrollOutcome => {
    if (typeof r === 'object' && passed.get(`${i}:${at[i]}`)) return { pick: opts[i][at[i]].ci, start_ms: r.start_ms, end_ms: r.end_ms, focus_x: focus.get(`${i}:${at[i]}`) ?? null }
    if (!opts[i].length) return { pick: null, why: 'no-match' }
    if (failed[i] && (at[i] >= opts[i].length || typeof r === 'object')) return { pick: null, why: 'failed-check' }
    return { pick: null, why: r === 'look-alike' ? 'look-alike' : r === 'no-room' ? 'no-room' : 'failed-check' }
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

/**
 * The file used for a stock video: the smallest of 1080p or more, else the smallest of 720p or more
 * (2026-12-15: a wide 1280x720 file cut to the vertical reel is a 405x720 slice enlarged 2.7x; at 1080p 1.8x)
 */
function sharpest<F extends { width: number; height: number }>(files: F[]): F | undefined {
  const by = (min: number) => files.filter(f => Math.min(f.width, f.height) >= min).sort((a, b) => a.width * a.height - b.width * b.height)[0]
  return by(1080) ?? by(720)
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
      const big = sharpest(files)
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
 * Pixabay allows ~100 searches a minute for its key (2026-12-15: with no fixed number of moments a
 * Make my clips run can ask far more): at most PIXABAY_PER_MIN start in any minute here, the rest wait
 */
const PIXABAY_PER_MIN = 80, PIXABAY_RETRY_MS = 20_000
const pixabayStarts: number[] = []
async function pixabayTurn(): Promise<void> {
  for (;;) {
    const now = Date.now()
    while (pixabayStarts.length && now - pixabayStarts[0] >= 60_000) pixabayStarts.shift()
    if (pixabayStarts.length < PIXABAY_PER_MIN) { pixabayStarts.push(now); return }
    await new Promise(r => setTimeout(r, pixabayStarts[0] + 60_000 - now + 50))
  }
}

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
    await pixabayTurn()
    let res = await fetch(`${base}/api/videos/?${params}`)
    // refused for its per-minute limit: once more, a little later
    if (res.status === 429) {
      await new Promise(r => setTimeout(r, PIXABAY_RETRY_MS))
      res = await fetch(`${base}/api/videos/?${params}`)
    }
    if (!res.ok) throw new Error(`Pixabay ${res.status}`)
    hits = { at: Date.now(), hits: ((await res.json()) as { hits?: PixabayHit[] }).hits ?? [] }
    pixabayCache.set(key, hits)
  }
  const found = hits.hits.flatMap(h => {
    if (h.isAiGenerated || h.isLowQuality) return []
    const files = Object.values(h.videos ?? {}).filter(f => f?.url)
    const big = sharpest(files)
    const small = [...files].sort((a, b) => a.width * a.height - b.width * b.height)[0]
    if (!big || !small) return []
    return [{
      ref: `pixabay:${h.id}`, provider: 'pixabay' as const, title: (h.tags ?? query).split(',').slice(0, 3).map(t => t.trim()).join(', '),
      thumb: small.thumbnail ?? big.thumbnail ?? '', preview: small.url, url: big.url, width: big.width, height: big.height, duration: h.duration ?? 0,
    }]
  })
  return [...found.filter(c => c.height > c.width), ...found.filter(c => c.height <= c.width)]
}

type CoverrHit = {
  id: string; title?: string; tags?: string[]; thumbnail?: string; poster?: string; duration?: number | string
  max_width?: number; max_height?: number; is_vertical?: boolean; is_premium?: boolean; is_ai_generated?: boolean
  urls?: { mp4?: string; mp4_preview?: string; mp4_download?: string }
}
const coverrCache = new Map<string, { at: number; hits: CoverrHit[] }>()
/** Until when Coverr is left alone after a "too many searches" answer */
let coverrRestUntil = 0

/**
 * Coverr results (COVERR_API_KEY as a Bearer token; its file links are signed for it), AI-made and
 * premium ones left out, vertical first. Its file is 1080p (max_width / max_height give the original's
 * shape). Its title and tags are the video's words (fitsMoment reads them). The key allows ~50 searches
 * an hour for everyone, the editor's stock panel included: searches are kept 24 h, and after a "too
 * many" answer Coverr is left out for an hour. Every file used is reported to Coverr (their API terms:
 * lib/broll.ts downloadStock in the worker, server/services/stock.ts importStock on the website).
 */
async function searchCoverr(query: string): Promise<StockCandidate[]> {
  const key = query.toLowerCase()
  let hits = coverrCache.get(key)
  if (!hits || Date.now() - hits.at > 24 * 3600_000) {
    if (Date.now() < coverrRestUntil) return []
    const base = process.env.COVERR_API_URL ?? 'https://api.coverr.co'
    const params = new URLSearchParams({ query: query.slice(0, 100), page: '0', page_size: '12', urls: 'true' })
    const res = await fetch(`${base}/videos?${params}`, { headers: { Authorization: `Bearer ${process.env.COVERR_API_KEY}` }, signal: AbortSignal.timeout(15_000) })
    if (res.status === 429) {
      coverrRestUntil = Date.now() + 3600_000
      console.log('[broll] Coverr: its hourly search limit is used up; left out for an hour')
      return []
    }
    if (!res.ok) throw new Error(`Coverr ${res.status}`)
    hits = { at: Date.now(), hits: ((await res.json()) as { hits?: CoverrHit[] }).hits ?? [] }
    coverrCache.set(key, hits)
  }
  const found = hits.hits.flatMap(v => {
    const url = v.urls?.mp4_download ?? v.urls?.mp4
    if (!v.id || !url || v.is_ai_generated || v.is_premium) return []
    const w = v.max_width ?? (v.is_vertical ? 1080 : 1920), h = v.max_height ?? (v.is_vertical ? 1920 : 1080)
    const k = Math.min(1, 1920 / Math.max(w, h))
    const width = Math.round(w * k), height = Math.round(h * k)
    if (Math.min(width, height) < 720) return []
    return [{
      ref: `coverr:${v.id}`, provider: 'coverr' as const,
      title: [v.title?.trim(), ...(v.tags ?? [])].filter(Boolean).join(', ').slice(0, 120) || query,
      thumb: v.thumbnail ?? v.poster ?? '', preview: v.urls?.mp4_preview ?? v.urls?.mp4 ?? url, url,
      width, height, duration: Math.round(Number(v.duration) || 0),
    }]
  })
  return [...found.filter(c => c.height > c.width), ...found.filter(c => c.height <= c.width)]
}

// ── Wikimedia Commons photos (regional moments) ────────────────────────────────
// As the website's photo search (server/services/stock.ts searchWikimediaPhotos): no key, a User-Agent
// on every request, pictures served in its standard widths (500, 1280 … px). Photos only (JPEG: no maps,
// diagrams or drawings), big enough to fill the reel, under a free licence that allows commercial use.

// (2026-12-28 paid test: from the Railway worker every Commons call came back "too busy" while the same call
// from a PC worked: Wikimedia's User-Agent policy asks for a way to reach the app — its site — or it limits cloud servers)
export const COMMONS_HEADERS = { 'User-Agent': 'Shortcut/1.0 (https://shortcutapp.in; reel editor B-roll stock photo search)' }
const COMMONS_W = 1280, COMMONS_THUMB_W = 500
/** The picture's short side at least this (cropped to the 9:16 reel) */
const COMMONS_MIN_PX = 900
/** The original file is used for a full-screen photo up to this size (bigger: the 1280 px copy) */
const FULL_MAX_BYTES = 20 * 1024 * 1024
const commonsCache = new Map<string, { at: number; items: StockCandidate[] }>()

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
  let why = ''
  const res = await fetch(`${base}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`, { headers: COMMONS_HEADERS, signal: AbortSignal.timeout(15_000) })
    .catch((e: unknown) => { why = e instanceof Error ? `${e.name}: ${e.message}` : String(e); return null })
  if (!res?.ok) {
    wikiFailed(base, res ? `HTTP ${res.status} ${(await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)}` : why)
    return null
  }
  const data = await res.json().catch(() => null) as (T & { error?: unknown }) | null
  if (data?.error) wikiFailed(base, `API error ${JSON.stringify(data.error).slice(0, 160)}`)
  return data && !data.error ? data : null
}

// Why a Wikimedia call failed, at most once a minute (2026-12-28: every call from the Railway worker failed,
// the same calls from a PC worked, and the reason was thrown away)
let wikiLogged = 0
function wikiFailed(base: string, why: string) {
  if (Date.now() - wikiLogged < 60_000) return
  wikiLogged = Date.now()
  console.warn(`[broll] Wikimedia call failed (${new URL(base).host}): ${why}`)
}

/** Once, when a Railway service starts: whether Wikipedia and Commons answer it (free: two small lookups) */
export async function probeWikimedia(): Promise<void> {
  for (const [name, base, params] of [
    ['wikipedia', wikipediaApi(), { action: 'query', titles: 'Charminar', prop: 'pageimages', piprop: 'name' }],
    ['commons', commonsApi(), { action: 'query', list: 'search', srnamespace: '6', srsearch: 'Charminar', srlimit: '1' }],
  ] as const) {
    const t0 = Date.now()
    const res = await fetch(`${base}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`, { headers: COMMONS_HEADERS, signal: AbortSignal.timeout(15_000) })
      .catch((e: unknown) => e instanceof Error ? `${e.name}: ${e.message}` : String(e))
    const said = typeof res === 'string' ? res : `HTTP ${res.status} ${(await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)}`
    console.log(`[broll] Wikimedia check: ${name} ${said} (${Date.now() - t0} ms)`)
  }
}
if (process.env.RAILWAY_ENVIRONMENT_NAME && !process.env.NODE_TEST_CONTEXT) setTimeout(() => { void probeWikimedia().catch(() => {}) }, 5_000).unref?.()

/**
 * The photos of the English Wikipedia article about the thing ("Charminar", "Hyderabadi biryani"; the
 * article's own picture first), read from Commons with their licences. Found by the article's title, not
 * by a search: Commons' search was "too busy" for whole afternoons (2026-12-14), a title lookup never is.
 * Files only Wikipedia has (film posters and other non-free pictures) are not on Commons, so never come.
 * No article by that name: the first word's ("Sankranti kites" → "Sankranti").
 */
async function articlePhotos(query: string, seen?: { article?: string; files: number }): Promise<StockCandidate[]> {
  const words = query.trim().split(/\s+/)
  for (const title of [...new Set([query.trim(), ...(words.length > 1 ? [words[0]] : [])])]) {
    const d = await wikiGet<{ query?: { pages?: Array<{ missing?: boolean; pageimage?: string; images?: Array<{ title: string }> }> } }>(wikipediaApi(), {
      action: 'query', titles: title, redirects: '1', prop: 'images|pageimages', imlimit: '50', piprop: 'name',
    })
    const page = d?.query?.pages?.[0] as { missing?: boolean; title?: string; pageimage?: string; images?: Array<{ title: string }> } | undefined
    if (!page || page.missing) continue
    const files = [...new Set([...(page.pageimage ? [`File:${page.pageimage.replace(/_/g, ' ')}`] : []), ...(page.images ?? []).map(i => i.title)])]
      .filter(t => /\.jpe?g$/i.test(t)).slice(0, 40)
    if (seen) { seen.article ??= page.title ?? title; seen.files += files.length }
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
  const seen = { article: undefined as string | undefined, files: 0 }
  const article = await articlePhotos(query, seen).catch(() => [])
  let items = article
  if (article.length < PHOTO_CANDIDATES) {
    const found = await commonsSearch(query).catch(() => null)
    if (found === null && !article.length) {
      // (2026-12-28: "no article" was said when the article had photos, all CC BY-SA, which are not used)
      const art = !seen.article ? 'no Wikipedia article' : !seen.files ? `the article "${seen.article}" has no photos` : `the article "${seen.article}" has ${seen.files} photos, none free enough (CC BY-SA and others are not used)`
      console.log(`[broll] Wikimedia "${query}": ${art}, and Commons search too busy: no photos this time`)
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

// ── Unsplash photos (talk about India; 2026-12-15) ─────────────────────────────
// UNSPLASH_ACCESS_KEY ("Client-ID"). Free photos only (Unsplash+ ones need a subscription), big enough.
// Pictures come from images.unsplash.com, which crops them on its side: the file used is the photo cut to
// the reel (1080 × 1920, its most detailed part — "entropy"), and the picture Gemini looks at is the same
// cut, small. Their API terms: the credit "Name · Unsplash" (post caption, as Commons'), the photo's own
// URLs used, and its download link called when a photo is used (reportPhotoUse). A new key allows 50
// searches an hour ("demo"; 5,000 once Unsplash approves it): kept 24 h, and after a refusal for the
// limit Unsplash is left out for an hour. UNSPLASH_API_URL only for testing.

type UnsplashPhoto = {
  id: string; width: number; height: number; description?: string | null; alt_description?: string | null
  premium?: boolean; plus?: boolean; sponsorship?: unknown; tags?: Array<{ title?: string }>
  urls?: { raw?: string }; links?: { html?: string; download_location?: string }; user?: { name?: string }
}
const unsplashApi = () => process.env.UNSPLASH_API_URL ?? 'https://api.unsplash.com'
const unsplashAuth = () => ({ Authorization: `Client-ID ${process.env.UNSPLASH_ACCESS_KEY}`, 'Accept-Version': 'v1' })
const unsplashCache = new Map<string, { at: number; items: StockCandidate[] }>()
let unsplashRestUntil = 0
/** The reel's size: what an Unsplash photo is cut to */
const REEL_W_PX = 1080, REEL_H_PX = 1920

/** The cut of an Unsplash picture: its raw URL with the size asked of images.unsplash.com */
function unsplashCut(raw: string, w: number, h: number): string {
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

/** An Unsplash request; null when it was refused for the hourly limit (then Unsplash rests an hour) */
async function unsplashGet<T>(path: string): Promise<T | null> {
  if (Date.now() < unsplashRestUntil) return null
  const res = await fetch(`${unsplashApi()}${path}`, { headers: unsplashAuth(), signal: AbortSignal.timeout(15_000) })
  if (res.status === 429 || (res.status === 403 && /rate limit/i.test(await res.clone().text().catch(() => '')))) {
    unsplashRestUntil = Date.now() + 3600_000
    console.log('[broll] Unsplash: its hourly limit is used up; left out for an hour')
    return null
  }
  if (!res.ok) throw new Error(`Unsplash ${res.status}`)
  if (res.headers.get('x-ratelimit-remaining') === '0') unsplashRestUntil = Date.now() + 3600_000
  return await res.json() as T
}

/** Free Unsplash photos for a search, portrait ones first (kept 24 h) */
export async function searchUnsplashPhotos(query: string): Promise<StockCandidate[]> {
  const key = query.toLowerCase()
  const hit = unsplashCache.get(key)
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.items
  const params = new URLSearchParams({ query: query.slice(0, 100), per_page: '15', content_filter: 'high' })
  const d = await unsplashGet<{ results?: UnsplashPhoto[] }>(`/search/photos?${params}`)
  if (!d) return []
  const found = (d.results ?? []).flatMap(p => unsplashPhoto(p) ?? [])
  // (the cut is always 9:16; the original's shape decides the order)
  const tall = (d.results ?? []).filter(p => p.height > p.width).map(p => `unsplash:${p.id}`)
  const items = [...found.filter(c => tall.includes(c.ref)), ...found.filter(c => !tall.includes(c.ref))]
  unsplashCache.set(key, { at: Date.now(), items })
  return items
}

/** One Unsplash photo by its id ("unsplash:<id>" without the prefix): re-read from Unsplash, never from what a browser sent */
export async function unsplashPhotoById(id: string): Promise<StockCandidate | null> {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || !process.env.UNSPLASH_ACCESS_KEY) return null
  const p = await unsplashGet<UnsplashPhoto>(`/photos/${encodeURIComponent(id)}`)
  return p ? unsplashPhoto(p) : null
}

/** Tell the library a photo was used, where its terms ask for it (Unsplash: its download link); never fails */
export async function reportPhotoUse(c: Pick<StockCandidate, 'ref' | 'track'>): Promise<void> {
  if (!c.ref.startsWith('unsplash:') || !process.env.UNSPLASH_ACCESS_KEY) return
  const id = c.ref.slice('unsplash:'.length)
  let url = `${unsplashApi()}/photos/${encodeURIComponent(id)}/download`
  try { if (c.track && new URL(c.track).origin === new URL(unsplashApi()).origin) url = c.track } catch { /* the plain one */ }
  await fetch(url, { headers: unsplashAuth(), signal: AbortSignal.timeout(10_000) }).catch(() => {})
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
