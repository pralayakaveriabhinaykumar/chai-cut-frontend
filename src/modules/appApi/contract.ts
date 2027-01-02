import { z } from 'zod'
import type { getChat, listChats } from '@/server/services/proEditChat'
import type { ThumbChoice, ThumbState } from '@/modules/thumbnail/types'

/**
 * The Shortcut phone app's API contract (plan: SHORTCUT_APP_PLAN.md, section 1: "a stable API for the app").
 *
 * The app (Simba47/shortcut-app) only calls routes under /api/app/v1. Each route's answer has a schema here, and
 * contract.test.ts checks every route against it. The rules:
 *   - a route may ADD fields to its answer
 *   - a route may never REMOVE or RENAME a field, or change its type: that needs /api/app/v2
 *   - every route under src/app/api/app/v1 must have its schema here (the test fails otherwise)
 * So work on the website can't break the app by accident: it fails this repo's tests first.
 *
 * Times are ISO strings. Ids are UUIDs (as strings). Bytes and milliseconds are numbers.
 */

/** Every error the app API answers with. `code` says what the app should do (e.g. token_expired → refresh) */
export const AppError = z.object({
  error: z.string(),
  code: z.string().optional(),
  /** What a step costs, when the app must ask first (code search_costs) */
  credits: z.number().optional(),
})

const iso = z.string()
const id = z.string().min(1)

// ── Health ───────────────────────────────────────────────────────────────────

export const Health = z.object({
  ok: z.literal(true),
  api: z.literal('app-v1'),
  /** Older app versions are asked to update (plan stage 10) */
  minAppVersion: z.string(),
  time: iso,
})

// ── Sign-in ──────────────────────────────────────────────────────────────────

export const User = z.object({
  id,
  email: z.string(),
  name: z.string().nullable(),
  /** The profile photo's address on this site (a path), or null */
  image: z.string().nullable(),
})

/** What every successful sign-in answers: the app keeps refreshToken in secure storage */
export const Session = z.object({
  accessToken: z.string(),
  accessExpiresAt: iso,
  refreshToken: z.string(),
  user: User,
  /** true when this sign-in made the account (Apple / Google first time) */
  newAccount: z.boolean(),
})

export const Refreshed = z.object({
  accessToken: z.string(),
  accessExpiresAt: iso,
  refreshToken: z.string(),
})

export const Ok = z.object({ ok: z.literal(true) })

export const SignupStarted = z.object({
  ok: z.literal(true),
  /** The next screen: the email code */
  next: z.literal('verify_code'),
})

// ── The account ──────────────────────────────────────────────────────────────

export const Me = z.object({
  user: User,
  /** How the account signs in: the app shows Change password only with a password, and asks for it to delete */
  account: z.object({
    hasPassword: z.boolean(),
    google: z.boolean(),
    apple: z.boolean(),
  }),
  plan: z.object({
    /** plans.ts key ('free' = no plan) */
    key: z.string(),
    name: z.string(),
    storageBytes: z.number(),
    maxFileSizeBytes: z.number(),
    maxClips: z.number().nullable(),
    /** null: no uploads limit (paid plans) */
    uploadsLimit: z.number().nullable(),
    retentionDays: z.number().nullable(),
    devices: z.number(),
  }),
  usage: z.object({ storageBytes: z.number(), videos: z.number(), clips: z.number() }),
  /** null: credits are off on this backend */
  credits: z.object({
    balance: z.number(),
    held: z.number(),
    nextExpiry: z.object({ amount: z.number(), at: iso }).nullable(),
  }).nullable(),
  trial: z.object({ used: z.boolean(), active: z.boolean(), endsAt: iso.nullable() }),
})

// ── Videos and clips ─────────────────────────────────────────────────────────

export const VideoStatus = z.enum(['uploaded', 'transcribing', 'awaiting_ok', 'ready', 'failed'])

export const Video = z.object({
  id,
  title: z.string().nullable(),
  status: z.string(),
  durationMs: z.number().nullable(),
  createdAt: iso,
  clipCount: z.number(),
  /** A picture for the list (short-lived link), once the worker has made one */
  posterUrl: z.string().nullable(),
  /** A link import's progress, 0–100 */
  downloadProgress: z.number().nullable(),
  /** Why processing failed, when it did */
  error: z.string().nullable(),
  /** When it is deleted (plan storage period), null: never */
  expiresAt: iso.nullable(),
  kept: z.boolean(),
  /**
   * The reading (transcript) of the whole video, a job of its own after the upload: queued / processing (still being
   * read), done, failed; null: none yet. A video can be status 'ready' (its file is in) while it is still being read.
   */
  readingStatus: z.enum(['queued', 'processing', 'done', 'failed']).nullable(),
})

export const ClipSummary = z.object({
  id,
  videoId: id,
  title: z.string().nullable(),
  startMs: z.number(),
  endMs: z.number(),
  /** draft · rendering · done · failed (done = an export exists) */
  status: z.string(),
  exported: z.boolean(),
  /** Changed since its last export */
  changedSinceExport: z.boolean(),
  /** Made by Make my clips */
  auto: z.boolean(),
  /** Where it came from: Make my clips, Ask AI, the old Best moments, or cut by hand (in lists; the website's boards) */
  origin: z.enum(['auto', 'ask', 'best', 'yours']).optional(),
  /** Opened in the editor at least once */
  edited: z.boolean().optional(),
  favorite: z.boolean(),
  /** Why the AI picked it */
  reason: z.string().nullable(),
  createdAt: iso,
  /** How long it plays (its stretch of the video) */
  durationMs: z.number(),
  /** Make my clips' score for it, 0–100 */
  score: z.number().nullable(),
  /** A caption and hashtags written for posting it */
  postCaption: z.string().nullable(),
  hashtags: z.array(z.string()).nullable(),
  /** The exported file (short-lived link) to play on the board, once exported */
  videoUrl: z.string().nullable(),
})

/** One clip with what its page needs */
export const ClipDetail = ClipSummary.extend({
  /**
   * What to play: 'export' = the exported file, as it will be shared; 'source' = before any export, the moment in the
   * video itself (fromMs–toMs of it, without captions or framing). null: nothing playable yet.
   */
  play: z.object({ kind: z.enum(['export', 'source']), url: z.string(), fromMs: z.number(), toMs: z.number().nullable() }).nullable(),
  /** What exporting costs now (free: a Make my clips clip's first export is in its price); null: credits are off */
  exportPrice: z.object({ credits: z.number(), free: z.boolean(), tooLong: z.boolean() }).nullable(),
  /** While exporting: waiting for a free exporter, or being made */
  exportJob: z.enum(['queued', 'processing']).nullable(),
  /** The last export failed (credits came back), in words */
  exportError: z.string().nullable(),
})

// ── Make my clips ────────────────────────────────────────────────────────────

export const MakeJob = z.object({
  id,
  /** confirm: it found fewer good moments (foundCount) than asked (clipCount) and waits for a yes */
  status: z.enum(['queued', 'running', 'done', 'failed', 'confirm']),
  progress: z.number(),
  /** What it is doing now, in words, and the progress it goes up to */
  stage: z.object({ text: z.string(), to: z.number() }).nullable(),
  error: z.string().nullable(),
  /** Stopped by the person (failed with no fault) */
  stopped: z.boolean(),
  clipCount: z.number(),
  foundCount: z.number(),
})

/** A sign-in of this account; `name` as people say it ("iPhone", "Chrome on Windows") */
export const Device = z.object({ id, name: z.string(), lastSeenAt: iso, current: z.boolean() })
/** What one Ask AI search of this video costs (0: included), `length`: why, in words */
export const AskPrice = z.object({ credits: z.number(), balance: z.number().nullable(), length: z.string() })
/** A moment Ask AI found; adding it to the clips: POST videos/[videoId]/clips with `ask` */
export const Moment = z.object({ id: z.string(), title: z.string(), startMs: z.number(), endMs: z.number(), summary: z.string(), reason: z.string().nullable(), score: z.number().nullable() })

const CaptionLook = z.object({ id: z.string(), name: z.string(), group: z.string(), color: z.string(), highlight: z.string(), box: z.string().nullable(), upper: z.boolean() })

/** A brand kit as the app shows and changes it */
export const AppBrandKit = z.object({
  id: z.string(), name: z.string(), isDefault: z.boolean(),
  /** Who shared it with this person (null: their own), and whether they may change it */
  sharedBy: z.string().nullable(), canEdit: z.boolean(),
  colors: z.object({ main: z.string(), accent: z.string(), extra: z.array(z.string()) }),
  /** colours: the logo's own. size: share of the frame's width. smart: moves to a corner clear of captions and faces */
  logo: z.object({
    url: z.string().nullable(), on: z.boolean(), colours: z.array(z.string()), size: z.number(), opacity: z.number(), corner: z.enum(['tl', 'tr', 'bl', 'br']),
    show: z.enum(['all', 'start', 'end']), seconds: z.number(), smart: z.boolean(),
  }),
  handle: z.string(),
  title: z.object({ on: z.boolean(), font: z.string().nullable(), color: z.string() }),
  captions: z.object({ on: z.boolean(), look: z.string().nullable(), font: z.string().nullable(), color: z.string(), highlight: z.string() }),
  /** Their own fonts: family is what text uses, name what people read */
  fonts: z.array(z.object({ family: z.string(), name: z.string() })),
})

export const MakeChoices = z.object({
  captionStyles: z.array(CaptionLook),
  /** color null: only the letters' edge shows */
  titleStyles: z.array(z.object({ id: z.string(), name: z.string(), color: z.string().nullable(), box: z.string().nullable(), edge: z.string().nullable(), upper: z.boolean() })),
  titleFonts: z.array(z.string()),
  /** captions / title: the kit brings its own look for them */
  brandKits: z.array(z.object({ id: z.string(), name: z.string(), isDefault: z.boolean(), captions: z.boolean(), title: z.boolean(), logo: z.boolean() })),
  /** The one that goes on when none is chosen */
  brandKit: z.string().nullable(),
  /** This person may have AI B-rolls (else stock footage only) */
  aiBrolls: z.boolean(),
  /** A low-quality video: asked before the first run; answer: what was said before */
  quality: z.object({ title: z.string(), body: z.string(), sharp: z.string(), anyway: z.string(), answer: z.boolean().nullable() }).nullable(),
})
export const MakeClipsState = z.object({
  job: MakeJob.nullable(),
  /** The most clips one run can ask for */
  maxClips: z.number(),
  /** null: credits are off on this backend (nothing is charged) */
  price: z.object({
    clipCredits: z.number(),
    perRun: z.number(),
    dayLeft: z.number(),
    videoLeft: z.number(),
    savedLeft: z.number(),
    /** 0: the next fresh search for moments is included */
    nextSearchCredits: z.number(),
    balance: z.number(),
  }).nullable(),
})

export const MakeStarted = z.object({
  jobId: id,
  /** How many it makes (can be fewer than asked: limitedBy says why) */
  clipCount: z.number(),
  limitedBy: z.string().nullable(),
  /** saved: from moments found before; new: a fresh search */
  search: z.enum(['saved', 'new']),
  /** Credits taken (given back for clips it doesn't make) */
  credits: z.number(),
})

// ── Finished work ────────────────────────────────────────────────────────────

/** What is still being made (GET jobs). progress: percent, when known. mark: changes when a job starts, moves on or ends */
export const RunningJobs = z.object({
  jobs: z.array(z.object({ id, kind: z.enum(['reading', 'clips', 'export']), status: z.enum(['queued', 'processing']), videoId: id, clipId: id.nullable(), progress: z.number().nullable(), stage: z.string().nullable() })),
  mark: z.string(),
  /** null: nothing is running, so no need to */
  askAgainMs: z.number().nullable(),
})

export const ActivityItem = z.object({
  id,
  kind: z.enum(['reading', 'clips', 'export']),
  ok: z.boolean(),
  /** As the website's notices say it */
  title: z.string(),
  text: z.string(),
  videoId: id,
  clipId: z.string().nullable(),
  made: z.number().nullable(),
  refunded: z.number(),
  at: iso,
})

// ── Credits ──────────────────────────────────────────────────────────────────

export const CreditRow = z.object({
  id,
  /** + added, − used */
  delta: z.number(),
  /** What it was for (plan, topup, render, reading …) */
  reason: z.string(),
  /** In words: "Exported “The best bit”" */
  note: z.string().nullable(),
  /** The video or clip it was for */
  refName: z.string().nullable(),
  createdAt: iso,
})

// ── Uploads ──────────────────────────────────────────────────────────────────

/** Whether a video can be uploaded and what reading it costs (asked before the upload starts) */
export const ReadingPrice = z.object({
  /** false: credits are off on this backend (nothing to show) */
  on: z.boolean(),
  credits: z.number().nullable(),
  balance: z.number().nullable(),
  uploadsLeft: z.number().nullable(),
  msLeft: z.number().nullable(),
  overMs: z.number().nullable(),
  limitedBy: z.enum(['plan', 'day']).nullable(),
  durationMs: z.number().nullable(),
  canUpload: z.boolean(),
  /** Why not, in plain words */
  reason: z.string().nullable(),
})

export const UploadStarted = z.object({ key: z.string(), uploadId: z.string(), partSize: z.number(), partCount: z.number() })

// ── Notices ──────────────────────────────────────────────────────────────────

export const Notices = z.object({
  plan: z.string(),
  topPlan: z.boolean(),
  credits: z.object({ balance: z.number(), expiring: z.object({ amount: z.number(), at: iso }).nullable() }).nullable(),
  trial: z.object({ active: z.boolean(), endsAt: iso.nullable() }),
  renewalFailed: z.object({ planName: z.string(), at: iso }).nullable(),
  storage: z.object({ usedBytes: z.number(), totalBytes: z.number() }).nullable(),
})

const ScanStatus = z.enum(['queued', 'running', 'done', 'failed'])
/** The clip's silent stretches (the video's own ms), or how looking for them is going */
export const Silences = z.object({ status: z.enum(['none', 'queued', 'running', 'done', 'failed', 'unavailable']), error: z.string().nullable(), ranges: z.array(z.tuple([z.number(), z.number()])), scan_start_ms: z.number().nullable(), scan_end_ms: z.number().nullable() })
const CleanVersion = z.object({ id: z.string(), steps: z.array(z.string()), strength: z.string(), said: z.array(z.string()), start_ms: z.number(), end_ms: z.number() })
/** Clean sound on a clip (lib/shared/cleanSound.ts CleanSoundView): what was heard and is suggested, the press on its way, the versions and which one plays */
export const CleanSound = z.object({
  run: z.object({ id: z.string(), status: ScanStatus, step: z.string().nullable(), changed: z.boolean().nullable(), said: z.array(z.string()), error: z.string().nullable() }).nullable(),
  sound: CleanVersion.extend({ url: z.string(), before_lufs: z.number().nullable(), after_lufs: z.number().nullable() }).nullable(),
  trail: z.array(CleanVersion), at: z.number(), kept: z.array(CleanVersion),
  measure: z.object({ status: ScanStatus, strength: z.string(), steps: z.array(z.object({ id: z.string(), suggested: z.boolean(), why: z.string().nullable() })), nothing: z.string(), error: z.string().nullable() }).nullable(),
  price: z.number().nullable(),
})
const HookJoin = z.object({ kind: z.string(), ms: z.number() }).nullable()
/** A hook (server/services/hooks.ts ClipHook): a few seconds of the clip's best moment, a video of its own to put first */
const Hook = z.object({
  id: z.string(), kind: z.enum(['make', 'another', 'restyle']), status: z.enum(['queued', 'running', 'ready', 'none', 'failed']), progress: z.number(), user_message: z.string().nullable(),
  mood: z.string().nullable(), style: z.string().nullable(), hook_video_id: z.string().nullable(), duration_ms: z.number().nullable(), url: z.string().nullable(), transition: HookJoin,
  choices_left: z.number(), moods: z.array(z.string()), fits: z.boolean(), stale: z.boolean(), risks: z.array(z.string()), asks: z.boolean(), more_looks: z.array(z.string()),
  start_later: z.object({ cut_ms: z.number(), first_words: z.string(), done: z.boolean() }).nullable(), title: z.object({ text: z.string(), roman: z.string().nullable() }).nullable(),
  looks: z.array(z.object({ look: z.string(), video_id: z.string(), duration_ms: z.number().nullable(), url: z.string(), transition: HookJoin,
    sounds: z.array(z.object({ slot: z.number(), name: z.string(), at_ms: z.number(), ms: z.number(), storage_path: z.string(), lufs: z.number().nullable(), url: z.string() })).optional() })),
})
export const Hooks = z.object({
  enabled: z.boolean(), hooks: z.array(Hook), prices: z.object({ make: z.number(), redo: z.number() }),
  captions: z.enum(['ok', 'none', 'no_speech']).optional(), min_ms: z.number().optional(), silent_ok: z.boolean().optional(),
})
/** A clip's covers, as the website's own drawing takes them (modules/thumbnail): the phone draws them with the same code */
type Chats = Awaited<ReturnType<typeof listChats>>; type Chat = Awaited<ReturnType<typeof getChat>>
export const ProEdits = z.custom<Chats>(v => Array.isArray((v as Chats)?.chats) && Array.isArray((v as Chats).videos))
export const ProEdit = z.custom<Chat & { note?: string }>(v => !!v && typeof (v as Chat).id === 'string' && Array.isArray((v as Chat).messages))
export const Cover = z.object({ cover: z.custom<ThumbState>(v => !!v && typeof (v as ThumbState).clip_id === 'string' && typeof (v as ThumbState).status === 'string') })
/** AI B-roll (lib/aiBrolls.ts): a picture found for a moment, and the moments where one helps (`at` null: none of them fits) */
const BrollAlt = z.object({ ref: z.string(), provider: z.string(), kind: z.enum(['video', 'photo']).optional(), title: z.string(), thumb: z.string(), preview: z.string(), url: z.string(), width: z.number(), height: z.number(), duration: z.number(), credit: z.string().optional() })
export const Brolls = z.object({ suggestions: z.array(z.object({
  start_ms: z.number(), end_ms: z.number(), said: z.string(), queries: z.array(z.string()), photo: z.string().optional(), alts: z.array(BrollAlt), at: z.number().nullable(), focus_x: z.number().nullish(),
})) })
/** What Make my clips thought of and left out, and why */
export const BrollsLeftOut = z.object({ dropped: z.array(z.object({ id: z.string(), at_ms: z.number().optional(), idea: z.string(), step: z.string(), why: z.string() })) })
/** Route (as its folder under src/app/api/app/v1) → method → the answer's schema */
/** A file of theirs that can go on a clip. `id`: a video's id, else where the file is kept (what a clip names) */
export const MediaFile = z.object({ kind: z.enum(['video', 'image', 'audio']), id: z.string(), name: z.string(), url: z.string().nullable(), durationMs: z.number().nullable() })
export const Sounds = z.object({ sounds: z.array(z.object({
  id: z.string(), name: z.string(), kind: z.enum(['music', 'sfx']), group: z.string().nullable(), seconds: z.number(), words: z.string().nullable(), url: z.string(),
})) })
const Loose = z.looseObject({})
export const ClipEdit = z.object({
  version: z.string(),
  clip: z.object({
    id: z.string(), videoId: z.string(), title: z.string().nullable(), videoTitle: z.string().nullable(), status: z.string(),
    /** Where it is in its video, now and when it was made */
    range: z.tuple([z.number(), z.number()]), madeRange: z.tuple([z.number(), z.number()]), videoMs: z.number().nullable(), pictureBox: z.unknown(),
    trims: z.array(z.unknown()), layers: Loose.nullable(), brand: Loose.nullable(), look: Loose.nullable(), subedit: Loose.nullable(),
    removeFillers: z.boolean(), originalSound: z.object({ volume: z.number(), muted: z.boolean() }),
  }),
  videoUrl: z.string().nullable(),
  /** The other videos it shows (B-roll) */
  media: z.record(z.string(), z.object({ url: z.string().nullable(), durationMs: z.number().nullable(), title: z.string().nullable() })),
  musicUrls: z.record(z.string(), z.string()),
  words: z.array(Loose), captionsPending: z.boolean(), captionStyle: Loose.nullable(),
  segments: z.array(Loose), textOverlays: z.array(Loose), audioTracks: z.array(Loose), transitions: z.array(Loose), overlays: z.array(Loose),
  tools: z.object({ enhance: z.boolean(), colour: z.boolean(), hook: z.boolean() }),
  /** Null: the tool is off */
  cleanSound: CleanSound.nullable(),
})

/** A clip's captions: their reading, or the words */
export const Captions = z.object({
  job: z.string().nullable(), state: z.enum(['none', 'waiting', 'reading', 'done', 'failed']), place: z.number().nullable(), reason: z.string().nullable(),
  words: z.array(Loose).nullable(),
  /** What reading the clip costs: what has no words yet, and all of it again. Null: credits are off */
  credits: z.object({ missing: z.number(), fresh: z.number() }).nullable(),
})

/** A clip's Sub-edit: the choices it was planned with, who is in its reading (null: not read yet), and how a reading on our server is going */
export const SubEdit = z.object({
  options: Loose.nullable(),
  read: z.object({ startMs: z.number(), endMs: z.number(), people: z.array(z.object({ id: z.number(), seenMs: z.number(), alive: z.boolean(), bestMs: z.number(), bestBox: z.array(z.number()) })) }).nullable(),
  job: z.object({ status: z.enum(['none', 'queued', 'processing', 'done', 'failed', 'stopped']), error: z.string().nullable(), elapsed_ms: z.number().nullable(), ahead: z.number().nullable(), estimate_ms: z.number() }),
})
/** One planned stretch, in the clip's own time: its layout and each box's moves, top to bottom */
const PlanPart = z.object({ start_ms: z.number(), end_ms: z.number(), layout: z.string(), slotKfs: z.array(z.array(z.object({ t_ms: z.number(), x: z.number(), y: z.number(), w: z.number(), h: z.number() }))), subedit: Loose })

export const CONTRACT = {
  'health': { GET: Health },
  'config': { GET: z.object({ off: z.record(z.string(), z.string()), minAppVersion: z.string(), updateUrl: z.string().nullable() }) },
  'auth/password': { POST: Session },
  'auth/signup': { POST: SignupStarted },
  'auth/verify-otp': { POST: Session },
  'auth/resend-code': { POST: Ok },
  'auth/forgot-password': { POST: Ok },
  'auth/reset-password': { POST: Ok },
  'auth/apple': { POST: Session },
  'auth/google': { POST: Session },
  'auth/refresh': { POST: Refreshed },
  'auth/signout': { POST: Ok },
  'me': { GET: Me, PATCH: z.object({ user: User }) },
  'me/password': { POST: Ok },
  'me/delete': { POST: Ok },
  'credits/history': { GET: z.object({ rows: z.array(CreditRow) }) },
  /** ?limit=1..100&after=<next>: a page, newest first; `next` null: that was the last. Without limit: all of them */
  'videos': { GET: z.object({ videos: z.array(Video), next: z.string().nullable() }) },
  'videos/[videoId]': { GET: z.object({ video: Video }), PATCH: z.object({ video: Video }), DELETE: Ok },
  'videos/delete': { POST: z.object({ deleted: z.number() }) },
  /** The video itself, to pick a moment in it (its light copy when there is one) */
  'videos/[videoId]/play': { GET: z.object({ url: z.string() }) },
  'videos/[videoId]/clips': { GET: z.object({ clips: z.array(ClipSummary) }), POST: z.object({ clip: ClipSummary }) },
  'clips/delete': { POST: z.object({ deleted: z.number() }) },
  /** Pages as 'videos'. Without limit: the newest 100 */
  'clips': { GET: z.object({ clips: z.array(ClipSummary), next: z.string().nullable() }) },
  'clips/[clipId]': { GET: z.object({ clip: ClipDetail }), PATCH: z.object({ clip: ClipDetail }) },
  'clips/[clipId]/edit': { GET: ClipEdit, POST: z.object({ version: z.string() }) },
  /** ?job=: that reading, else the one on its way. `words`: when none is. POST: read (only what has no words; `fresh`: all of it again), charged as on the website. PATCH: a word put right */
  'clips/[clipId]/captions': { GET: Captions, POST: z.object({ job: z.string().nullable() }), PATCH: Ok, DELETE: z.object({ stopped: z.boolean() }) },
  /** GET: as it is. POST: read on our server (the phone couldn't), charged as on the website; 402 subjects_cost: ask, then `pay`. DELETE: stop */
  'clips/[clipId]/subedit': { GET: SubEdit, POST: SubEdit, DELETE: SubEdit },
  /** Planned on our server only. `options`: up to 6 sets of choices, a plan each; with `tap`: one person at a moment, as a cutaway */
  'clips/[clipId]/subedit/plan': { POST: z.union([z.object({ plans: z.array(z.object({ parts: z.array(PlanPart), report: Loose, shots: z.array(Loose) })) }), z.object({ cutaway: Loose.nullable() })]) },
  /** The phone's own reading (gzip allowed): `check` first (what to read, the price), then `cast`; or how a try ended */
  'clips/[clipId]/subedit/reading': { POST: z.union([
    SubEdit,
    z.object({ credits: z.number(), startMs: z.number(), endMs: z.number(), video: z.object({ url: z.string(), size: z.number(), copy: z.boolean() }).nullable(), tryId: z.string().nullable(), reader: z.number() }),
    z.object({ tries: z.number() }),
  ]) },
  /** Clean up: the clip's silences. POST: look for them between two moments of the video (free) */
  'clips/[clipId]/brolls': { GET: BrollsLeftOut, POST: Brolls },
  'clips/[clipId]/brolls/stock': { POST: z.object({ alts: z.array(BrollAlt) }) },
  'clips/[clipId]/brolls/file': { POST: z.object({ item: MediaFile }) },
  'clips/[clipId]/brolls/remake': { GET: z.object({ status: ScanStatus, videoId: z.string().nullable(), prompt: z.string().nullable(), message: z.string().nullable() }), POST: z.object({ id: z.string() }) },
  'clips/[clipId]/brolls/feedback': { POST: z.object({ ok: z.literal(true) }) },
  'clips/[clipId]/silences': { GET: Silences, POST: Silences },
  /** 404 while the tool is off. POST `measure`: listen to the clip (free); else do the steps, charged as on the website: 402 clean_sound_cost unless `pay` is the price shown. PATCH: another version, or the original. DELETE: stop */
  'clips/[clipId]/hook': { GET: Hooks, POST: Hooks },
  'clips/[clipId]/cover': { GET: Cover, POST: Cover, PATCH: z.object({ ok: z.literal(true), kept: z.boolean(), choice: z.custom<ThumbChoice>() }) },
  'clips/[clipId]/cover/photo': { POST: z.object({ key: z.string(), url: z.string() }) },
  /** Pro edit: 404 `off` while it is switched off. POST: a new one; `waits`: they wrote only "wait", nothing was started */
  'pro-edit': { GET: ProEdits, POST: z.object({ id: z.string().optional(), waits: z.string().optional() }) },
  /** POST: the next message, with what was tapped on a plan. Answers the chat as it is then */
  'pro-edit/[chatId]': { GET: ProEdit, POST: ProEdit },
  /** The plan answered (an empty one: "Go with your plan"): the edit starts, once. 409: there is a newer plan */
  'pro-edit/[chatId]/brief': { POST: ProEdit },
  /** A message that waits for the video being made. POST: send one that was held back; DELETE: take it back */
  'pro-edit/[chatId]/next': { POST: ProEdit, DELETE: ProEdit },
  'clips/[clipId]/clean-sound': { GET: CleanSound, POST: CleanSound, PATCH: CleanSound, DELETE: CleanSound },
  'media': { GET: z.object({ items: z.array(MediaFile) }), POST: z.object({ item: MediaFile }), DELETE: Ok },
  'media/sounds': { GET: Sounds, POST: z.object({ item: MediaFile }) },
  'media/template': { POST: z.object({ path: z.string(), url: z.string() }) },
  'clips/[clipId]/export': { POST: z.object({ clip: ClipDetail }) },
  'clips/[clipId]/export/cancel': { POST: z.object({ clip: ClipDetail }) },
  'clips/[clipId]/download': { GET: z.object({ url: z.string(), fileName: z.string(), expiresAt: iso }) },
  'videos/[videoId]/make-clips': { GET: MakeClipsState, POST: MakeStarted, DELETE: Ok },
  'videos/[videoId]/make-clips/choices': { GET: MakeChoices },
  'videos/[videoId]/make-clips/confirm': { POST: Ok },
  'jobs': { GET: RunningJobs },
  'activity': { GET: z.object({ running: z.number(), items: z.array(ActivityItem) }) },
  'notices': { GET: Notices },
  /** A stream (text/event-stream), not JSON: event `job` { id, kind, status, videoId?, clipId?, pct? }; 204: off, keep asking */
  'events': { GET: z.object({ id: z.string(), kind: z.string(), status: z.string(), videoId: z.string().optional(), clipId: z.string().optional(), pct: z.number().optional() }) },
  'me/devices': { GET: z.object({ devices: z.array(Device), most: z.number() }), DELETE: Ok },
  'me/photo': { GET: z.object({ url: z.string().nullable() }), POST: z.object({ url: z.string().nullable() }), DELETE: Ok },
  'me/people': { GET: z.object({ on: z.boolean() }), DELETE: Ok },
  'clips/[clipId]/brand': { GET: z.object({ kit: z.string().nullable(), kits: z.array(z.object({ id, name: z.string(), isDefault: z.boolean(), shared: z.boolean() })) }), POST: z.object({ kit: z.string().nullable() }) },
  'brand-kits': {
    GET: z.object({ kits: z.array(AppBrandKit), limit: z.number(), looks: z.array(CaptionLook), fonts: z.array(z.string()) }),
    POST: z.object({ kit: AppBrandKit }),
  },
  'brand-kits/[kitId]': { PATCH: z.object({ kit: AppBrandKit }), DELETE: Ok },
  'brand-kits/[kitId]/logo': { POST: z.object({ kit: AppBrandKit }) },
  'brand-kits/[kitId]/font': { POST: z.object({ kit: AppBrandKit }) },
  'brand-kits/[kitId]/link': { POST: z.object({ kit: AppBrandKit, found: z.array(z.string()) }) },
  'videos/[videoId]/ask': { GET: AskPrice, POST: z.object({ moments: z.array(Moment) }) },
  'uploads/price': { POST: ReadingPrice },
  'uploads/start': { POST: UploadStarted },
  'uploads/parts': { POST: z.object({ urls: z.record(z.string(), z.string()) }) },
  'uploads/finish': { POST: z.object({ video: Video }) },
  'uploads/abort': { POST: Ok },
  'videos/link': { POST: z.object({ video: Video }) },
  'videos/[videoId]/retry': { POST: Ok },
  'videos/[videoId]/continue': { POST: Ok },
  'push/register': { POST: Ok },
  'push/unregister': { POST: Ok },
} as const satisfies Record<string, Record<string, z.ZodType>>

export type AppRoute = keyof typeof CONTRACT

// ── Request bodies (the app sends these; unknown fields are ignored) ─────────

/** The phone, for the device list and support (all optional) */
export const DeviceInfo = z.object({
  platform: z.enum(['ios', 'android']).optional(),
  deviceName: z.string().max(120).optional(),
  appVersion: z.string().max(40).optional(),
})

const email = z.string().trim().min(3).max(254).email()

export const PasswordSignIn = DeviceInfo.extend({ email, password: z.string().min(1).max(200) })
export const SignupBody = z.object({ email, password: z.string().min(1).max(200) })
// (password: the one chosen at sign-up, sent again with the code — it opens the account even if someone else signed up with the email
// in between; an app that does not send it works as before)
export const VerifyOtpBody = DeviceInfo.extend({ email, code: z.string().trim().min(4).max(12), password: z.string().min(1).max(200).optional() })
export const ResendBody = z.object({ email, purpose: z.enum(['signup', 'password_reset']) })
export const ForgotBody = z.object({ email })
export const ResetBody = z.object({ email, code: z.string().trim().min(4).max(12), password: z.string().min(1).max(200) })
export const AppleBody = DeviceInfo.extend({
  identityToken: z.string().min(20),
  nonce: z.string().min(8).max(200),
  givenName: z.string().max(60).nullish(),
  familyName: z.string().max(60).nullish(),
})
export const GoogleBody = DeviceInfo.extend({ idToken: z.string().min(20) })
export const RefreshBody = z.object({ refreshToken: z.string().min(20), attempt: z.string().regex(/^[\w-]{8,80}$/).optional() })
export const NameBody = z.object({ name: z.string().max(80) })
export const PasswordChangeBody = z.object({ current: z.string().min(1).max(200), next: z.string().min(1).max(200) })
/** Deleting needs the password when the account has one, and always the typed word DELETE */
export const DeleteBody = z.object({ password: z.string().max(200).optional(), confirm: z.literal('DELETE') })
export const PriceBody = z.object({ size: z.number().positive(), durationMs: z.number().nonnegative().nullish() })
export const StartBody = z.object({
  name: z.string().min(1).max(300), size: z.number().positive(), type: z.string().max(100).optional(), durationMs: z.number().nonnegative().nullish(),
})
export const PartsBody = z.object({ key: z.string().min(1).max(300), uploadId: z.string().min(1).max(1000), partNumbers: z.array(z.number().int()).min(1).max(100) })
export const FinishBody = z.object({
  key: z.string().min(1).max(300), uploadId: z.string().min(1).max(1000),
  parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string().min(1).max(200) })).min(1).max(10_000),
  title: z.string().max(200).nullish(), durationMs: z.number().nonnegative().nullish(),
})
export const AbortBody = z.object({ key: z.string().min(1).max(300), uploadId: z.string().min(1).max(1000) })
export const LinkBody = z.object({ url: z.string().min(8).max(2000) })
export const MakeBody = z.object({
  count: z.number().int().min(1).max(10),
  captions: z.boolean().optional(),
  title: z.boolean().optional(),
  /** native: the speaker's own script; roman: English letters (Tenglish, Hinglish…) */
  captionLanguage: z.enum(['native', 'roman']).optional(),
  titleLanguage: z.enum(['roman', 'english', 'native']).optional(),
  /** more (default): from moments found before while any are left; new: search again */
  search: z.enum(['more', 'new']).optional(),
  /** Agreed to a search's credits (asked with code search_costs) */
  pay: z.boolean().optional(),
  // The looks, from videos/:id/make-clips/choices. Not sent: as before (the usual look; the default brand kit)
  captionStyle: z.string().max(70).optional(),
  titleStyle: z.string().max(30).optional(),
  titleFont: z.string().max(60).optional(),
  /** 'none', or a kit's id */
  brandKit: z.string().max(40).optional(),
  brolls: z.enum(['off', 'stock', 'ai']).optional(),
  /** With ai: at most about 3, 6 or 8 a minute; auto: as the clip needs */
  brollAmount: z.enum(['light', 'normal', 'more', 'auto']).optional(),
  /** The answer to the low-quality question: split layouts anyway */
  splitsAnyway: z.boolean().optional(),
})
/** (the database refuses a null character) */
const words = z.string().transform(s => s.replaceAll('\u0000', '').trim())
export const VideoPatchBody = z.object({ title: words.pipe(z.string().min(1).max(120)) })
/** All of them or none: one that isn't theirs, or is being worked on, and nothing is deleted */
export const DeleteManyBody = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) })
/** A clip cut by hand: its stretch of the video */
export const NewClipBody = z.object({ startMs: z.number().int().min(0).max(2_147_483_647), endMs: z.number().int().max(2_147_483_647), title: words.pipe(z.string().max(200)).optional(),
  /** Found by Ask AI: the words searched for and why it was picked (the clip board tells such a clip by it) */
  ask: z.object({ query: words.pipe(z.string().max(200)), reason: z.string().max(5000).nullish(), score: z.number().min(0).max(100).nullish() }).optional() })
/** A row of a clip as it is stored: what an app doesn't know of it is kept and sent back */
export const TemplatePictureBody = z.union([z.object({ icon: z.enum(['instagram', 'youtube', 'whatsapp']) }), z.object({ kit: z.string().max(40) })])
export const RemoveMediaBody = z.object({ kind: z.enum(['video', 'image', 'audio']), id: z.string().min(1).max(500) })
export const SoundBody = z.object({ id: z.string().min(1).max(200) })
const EditRow = z.looseObject({ id: z.uuid() })
const Ms = z.number().min(-1e9).max(1e9)
const Timed = EditRow.extend({ start_ms: Ms, end_ms: Ms })
/** What the phone's editor saves: the same as the website's, and the version it was made from */
export const CaptionsBody = z.object({ language: z.enum(['unknown', 'te-IN', 'hi-IN', 'en-IN']).default('unknown'), fresh: z.boolean().default(false) })
export const SubEditBody = z.object({ pay: z.boolean().default(false), style: z.enum(['auto', 'film', 'podcast']).default('auto') })
const Cut = { start_ms: z.number().min(0).max(1e9), end_ms: z.number().min(0).max(1e9) }
export const SilencesBody = z.object(Cut)
/** The clip's words as they are heard on its timeline, which starts at `start_ms` */
export const BrollsBody = z.object({ ...Cut, level: z.number().int().min(1).max(5).default(3), words: z.array(z.object({ word: z.string().transform(w => w.slice(0, 60)), start_ms: Ms, end_ms: Ms })).min(1).max(6000) }).refine(b => b.end_ms > b.start_ms)
const Shot = z.record(z.string(), z.unknown())
export const BrollStockBody = z.object({ queries: z.array(z.string().max(200)).max(8), subject: z.string().max(200).optional(), photo: z.string().max(200).optional() })
export const BrollFileBody = z.object({ ref: z.string().max(80), url: z.string().max(2000).default(''), title: z.string().max(300).default(''), focusX: z.number().min(0).max(1).nullish() })
export const BrollRemakeBody = z.object({ part: z.string().max(64), shot: Shot, note: z.string().max(300).default('') })
export const BrollFeedbackBody = z.object({ action: z.enum(['swap', 'remake', 'remove', 'own', 'find_stock']), reason: z.string().max(40).nullish(), note: z.string().max(300).nullish(), shot: Shot })
export const CleanSoundBody = z.object({ ...Cut, measure: z.boolean().default(false), steps: z.array(z.string().max(20)).max(20).default([]), strength: z.string().max(20).default('normal'), pay: z.number().optional() })
const HookPress = { pay: z.boolean().default(false), /** false: without sound effects */ sfx: z.boolean().default(true) }
// Pro edit (the website's own cleaning does the rest: services/proEditChat.ts)
const typed = z.string().max(20_000)
const Answers = z.object({
  round: z.number().int().min(0).optional(), choices: z.record(z.string().max(60), z.union([z.number().int(), z.array(z.number().int()).max(60)])).optional(),
  names: z.record(z.string().max(80), z.string().max(80)).optional(), fixes: z.array(z.object({ shot: z.string().max(80), field: z.string().max(40).optional(), value: z.string().max(200) })).max(200).optional(),
  highlight: z.array(z.string().max(80)).max(200).optional(), parts: z.array(z.string().max(80)).max(200).optional(),
})
export const ProStartBody = z.object({ takes: z.array(z.uuid()).min(1).max(200), prompt: typed.default(''), shape: z.literal('wide').optional() })
export const ProMessageBody = z.object({ prompt: typed.min(1), answers: Answers.optional() })
export const ProAnswerBody = Answers
export const ProNextBody = z.object({ id: z.uuid() })
export const HookBody = z.discriminatedUnion('do', [
  z.object({ do: z.literal('make'), ...HookPress, anyway: z.boolean().default(false) }), z.object({ do: z.literal('another'), ...HookPress }),
  z.object({ do: z.literal('style'), ...HookPress, mood: z.string().max(20).optional(), look: z.string().max(20).optional() }),
])
const Words = z.string().max(200).default('')
export const CoverBody = z.discriminatedUnion('do', [
  /** `text`: words typed instead of the AI's */
  z.object({ do: z.literal('make'), again: z.boolean().default(false), lang: z.enum(['english', 'native', 'hybrid']).optional(), text: z.object({ top: Words, key: Words, bottom: Words }).optional() }),
  z.object({ do: z.literal('language'), lang: z.enum(['english', 'native', 'hybrid']) }),
  z.object({ do: z.literal('downloaded'), style: z.number().int() }),
])
/** What was chosen and changed (cleaned by the website's own cleanChoice); `set`: the covers it was done on */
export const SaveCoverBody = z.object({ set: z.string().max(200), choice: z.record(z.string(), z.unknown()) })
export const CleanSoundGoBody = z.union([z.object({ at: z.number().int().min(0) }), z.object({ id: z.string().max(100).nullable() })])
export const StopCaptionsBody = z.object({ job: z.uuid() })
export const WordBody = z.object({ id: z.uuid(), field: z.enum(['word', 'word_roman']), text: z.string().trim().min(1).max(100) })

export const SaveEditBody = z.object({
  base: z.string().length(32),
  segments: z.array(Timed.extend({ layout: z.string().max(40), sort_order: z.number(), crop_boxes: z.array(EditRow.extend({
    slot_index: z.number().int().min(0).max(20),
    keyframes: z.array(z.looseObject({ t_ms: Ms, x: z.number(), y: z.number(), w: z.number(), h: z.number() })).max(5000).optional(),
  })).max(20) })).min(1).max(2000),
  captionStyle: z.looseObject({}).nullable(),
  /** The captions' key words were changed on this phone; else the stored ones stay */
  keyWords: z.boolean().optional(),
  textOverlays: z.array(Timed.extend({ text: z.string().max(5000) })).max(1000),
  audioTracks: z.array(EditRow.extend({ start_ms: Ms })).max(200),
  transitions: z.array(EditRow.extend({ after_segment_id: z.uuid(), type: z.string().max(40), duration_ms: Ms })).max(2000),
  overlays: z.array(Timed.extend({ type: z.string().max(20) })).max(1000),
  layers: z.looseObject({}).nullable(),
  trims: z.array(z.tuple([Ms, Ms])).max(5000).optional(),
  range: z.tuple([Ms, Ms]).optional(),
  removeFillers: z.boolean().optional(),
  originalSound: z.object({ volume: z.number().min(0).max(1), muted: z.boolean() }).optional(),
  brand: z.looseObject({}).nullable().optional(),
  look: z.looseObject({}).nullable().optional(),
  subedit: z.object({ options: z.looseObject({}) }).optional(),
})
export const ClipPatchBody = z.object({ title: z.string().max(200).nullable().optional(), favorite: z.boolean().optional() })
export const PushBody = z.object({ token: z.string().min(10).max(300), platform: z.enum(['ios', 'android']).optional() })

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const KitName = z.string().trim().min(1).max(40)
const Family = z.string().max(80).nullable()
export const NewKitBody = z.object({ name: KitName.optional() })
/** Only what was changed; the rest of the kit stays */
export const BrandKitChange = z.object({
  name: KitName, isDefault: z.boolean(), handle: z.string().trim().max(40),
  colors: z.object({ main: Hex, accent: Hex, extra: z.array(Hex).max(3) }).partial(),
  logo: z.object({
    remove: z.literal(true), size: z.number().min(0.06).max(0.5), opacity: z.number().min(0.1).max(1), corner: z.enum(['tl', 'tr', 'bl', 'br']),
    show: z.enum(['all', 'start', 'end']), seconds: z.number().min(1).max(15), smart: z.boolean(),
  }).partial(),
  title: z.object({ on: z.boolean(), font: Family, color: Hex }).partial(),
  captions: z.object({ on: z.boolean(), look: z.string().max(60).nullable(), font: Family, color: Hex, highlight: Hex }).partial(),
  removeFont: z.string().max(80),
}).partial()
export const KitLinkBody = z.object({ url: z.string().trim().min(3).max(500) })
export const BrandBody = z.object({ kit: z.uuid().nullable() })
/** `pay`: its price was agreed to */
export const AskBody = z.object({ query: words.pipe(z.string().min(1).max(200)), pay: z.boolean().optional() })
