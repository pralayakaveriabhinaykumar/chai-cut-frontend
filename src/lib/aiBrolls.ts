import type { BrollAlt } from '@chai-cut/shared'

/**
 * AI B-rolls (user, 2026-12-14): Make my clips' B-roll, and the editor's AI B-rolls ▸ Get B-rolls, put
 * stock videos and real Wikimedia Commons photos over the moments where a picture helps — full screen.
 * What was picked and why (what the speaker says there, the searches, every candidate looked at) is kept
 * beside the clip in its note, clips.layers.aiBrolls, by the id of what shows it: the B-roll part (a video
 * on the B-roll lane) or the photo (a full-frame photo). The worker writes it (lib/broll.ts AiBroll — the
 * same shape); the editor lists, swaps and keeps it.
 */
export interface AiBrollInfo {
  kind: 'video' | 'photo'
  /** When it was put in (timeline ms) */
  start_ms: number; end_ms: number
  /** What the speaker says there: why it was picked */
  said: string
  /** The searches it came from; `photo`: the Wikipedia article looked up for a real photo */
  queries: string[]
  photo?: string
  /** Every candidate looked at, and which one shows */
  alts: BrollAlt[]
  at: number
  /** Agentic B-roll (2026-12-28, the worker's lib/aiBroll.ts): why the shot is there — the idea, the feeling,
   *  what kind of shot (it decides the source), the options imagined and why this one — where it came from,
   *  and an AI picture's description */
  idea?: string; feeling?: string; why?: string; shot_kind?: string; options?: string[]; subject?: string
  /** Its size (the worker's lib/aiBrollPlace.ts): full (absent), half (a Split: the shot on top, the speaker below), attached
   *  (a small corner picture, a video overlay) or pop (a graphic over the speaker, lib/aiBrollPops.ts: a see-through overlay) */
  format?: 'half' | 'attached' | 'pop'
  /** (graphic: a card drawn from what was said — a full-screen B-roll part or a pop over the speaker; it has no other options) */
  source?: 'library video' | 'library photo' | 'ai picture' | 'ai video' | 'graphic' | 'upload'; prompt?: string
  /** B-roll v2 task 9.4 (NEXT_PUBLIC_BROLL_SHARED): why the plan chose it, in plain words (the worker's planClip chosenWhy) */
  chose?: string
  /** (and its size's points and reasons, the worker's Stage 4; `full_video`: the 9:16 video a half cut to 9:8 keeps) */
  size?: { points: number; why: string[]; full_video?: string }
  /** (the videos each candidate shows as, by its ref: the editor reads which one the part shows — an Undo of a swap) */
  shown?: Record<string, string[]>
  /** B-roll v2 gate 10: the plan's decision it is (the worker's broll_decisions n) and the picture first laid — what became
   *  of it is found by this (server/services/brollLearn.ts), never by its time */
  plan?: { n: number; ref: string }
}

/** B-roll v2 Stage 9 in the editor (task 9.4): why this picture, reserves as Swap, one tap full or half, Undo — off: as before */
export const brollSharedOn = () => process.env.NEXT_PUBLIC_BROLL_SHARED === 'on'

/**
 * The AI label (Agentic B-roll stage 6, 2026-12-28): India's IT rules (in force 20 Feb 2026) ask realistic AI-made
 * visuals to be labelled, and platforms ask creators to declare them. A clip with AI pictures says so in the editor
 * and offers this line in the post caption — the creator's choice, on its own line, never doubled.
 */
export const AI_LABEL = 'Contains AI-generated visuals.'
export const hasAiLabel = (caption: string | null | undefined) => (caption ?? '').split('\n').some(l => l.trim() === AI_LABEL)
/** The caption with the AI label put in (after the text, before the photo credits) or taken out */
export function withAiLabel(caption: string | null | undefined, on: boolean): string {
  // (the label out, and the blank line it leaves: never two blank lines in a row)
  const lines = (caption ?? '').split('\n').filter(l => l.trim() !== AI_LABEL)
    .filter((l, i, all) => l.trim() || i === 0 || all[i - 1].trim())
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (!on) return lines.join('\n')
  const credit = lines.findIndex(l => /^Photo: /.test(l.trim()))
  const body = credit < 0 ? lines : lines.slice(0, credit)
  while (body.length && !body[body.length - 1].trim()) body.pop()
  const credits = credit < 0 ? [] : lines.slice(credit)
  return [...body, ...(body.length ? [''] : []), AI_LABEL, ...(credits.length ? [''] : []), ...credits].join('\n')
}
/** A shot shows an AI-made picture */
export const isAiPicture = (b: Pick<AiBrollInfo, 'source' | 'alts' | 'at'>) =>
  // (BROLL_SHARED: an AI picture's Swap has stock videos too — swapped to one, what shows is no AI picture)
  (b.source === 'ai picture' && !(brollSharedOn() && b.alts[b.at] && !isAiAlt(b.alts[b.at]))) || isAiAlt(b.alts[b.at])

/** An AI B-roll picture's candidate: "ai:<its asset video id>" (no library file; its title is its description) */
export const AI_ALT = /^ai:[0-9a-f-]{36}$/
export const isAiAlt = (a: { ref: string } | undefined) => !!a && AI_ALT.test(a.ref)

const STR = (x: unknown, n: number) => (typeof x === 'string' ? x.slice(0, n) : '')
const NUM = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
/** Pictures and files only from the libraries B-roll uses */
const HOST = /(^|\.)(pixabay\.com|pexels\.com|coverr\.co|wikimedia\.org)$|^images\.unsplash\.com$/
const okUrl = (x: unknown) => { try { return typeof x === 'string' && new URL(x).protocol === 'https:' && HOST.test(new URL(x).hostname) } catch { return false } }

/** One candidate made safe, or null */
export function cleanAlt(x: unknown): BrollAlt | null {
  const a = x as Record<string, unknown> | null
  if (!a || typeof a !== 'object') return null
  const ref = STR(a.ref, 80)
  // an AI picture made for the clip: the user's own asset video, nothing to fetch from a library
  if (AI_ALT.test(ref)) {
    return { ref, provider: 'ai', title: STR(a.title, 300), thumb: '', preview: '', url: '', width: NUM(a.width) ?? 1080, height: NUM(a.height) ?? 1920, duration: NUM(a.duration) ?? 0 }
  }
  if (!/^((pixabay|pexels):\d+|coverr:[A-Za-z0-9_-]{1,64}|wikimedia:\d{1,12}|unsplash:[A-Za-z0-9_-]{1,32})$/.test(ref) || !okUrl(a.url) || !okUrl(a.thumb)) return null
  const photo = a.kind === 'photo' || ref.startsWith('wikimedia:') || ref.startsWith('unsplash:')
  return {
    ref, provider: STR(a.provider, 20), title: STR(a.title, 160), ...(photo ? { kind: 'photo' as const } : {}),
    thumb: a.thumb as string, preview: okUrl(a.preview) ? a.preview as string : '', url: a.url as string,
    width: NUM(a.width) ?? 0, height: NUM(a.height) ?? 0, duration: NUM(a.duration) ?? 0,
    ...(photo && typeof a.credit === 'string' ? { credit: a.credit.slice(0, 300) } : {}),
  }
}

/** One AI B-roll made safe, or null */
export function cleanAiBroll(x: unknown): AiBrollInfo | null {
  const b = x as Record<string, unknown> | null
  if (!b || typeof b !== 'object') return null
  const alts = (Array.isArray(b.alts) ? b.alts : []).slice(0, 24).flatMap(a => cleanAlt(a) ?? [])
  const at = NUM(b.at), start = NUM(b.start_ms), end = NUM(b.end_ms)
  // (a graphic is drawn, not picked: no candidates to swap to — 2026-12-29, graphics over the speaker)
  const graphic = b.source === 'graphic' && !alts.length && at === 0
  if ((!alts.length && !graphic) || at === null || at < 0 || (!graphic && at >= alts.length) || start === null || end === null) return null
  return {
    kind: b.kind === 'photo' ? 'photo' : 'video', start_ms: Math.round(start), end_ms: Math.round(end),
    said: STR(b.said, 400), queries: (Array.isArray(b.queries) ? b.queries : []).flatMap(q => (typeof q === 'string' ? [q.slice(0, 60)] : [])).slice(0, 4),
    ...(typeof b.photo === 'string' && b.photo ? { photo: b.photo.slice(0, 60) } : {}),
    alts, at: Math.round(at),
    ...reasons(b),
  }
}

const SOURCES = ['library video', 'library photo', 'ai picture', 'ai video', 'graphic', 'upload'] as const
/** An Agentic B-roll's why, made safe (only what is there) */
function reasons(b: Record<string, unknown>): Partial<AiBrollInfo> {
  const out: Partial<AiBrollInfo> = {}
  for (const [k, n] of [['idea', 200], ['feeling', 60], ['why', 300], ['shot_kind', 30], ['subject', 40], ['prompt', 600]] as const) {
    const v = STR(b[k], n).trim()
    if (v) out[k] = v
  }
  const options = (Array.isArray(b.options) ? b.options : []).flatMap(o => (typeof o === 'string' && o.trim() ? [o.trim().slice(0, 200)] : [])).slice(0, 3)
  if (options.length) out.options = options
  if (SOURCES.includes(b.source as never)) out.source = b.source as AiBrollInfo['source']
  if (b.format === 'half' || b.format === 'attached' || b.format === 'pop') out.format = b.format
  // (gate 10: the decision the worker named — kept whatever the switch, like the size: a save must not lose it)
  const p = b.plan as { n?: unknown; ref?: unknown } | null | undefined
  if (p && typeof p === 'object' && typeof p.n === 'number' && Number.isInteger(p.n) && p.n >= 0 && p.n < 100000 && typeof p.ref === 'string') out.plan = { n: p.n, ref: STR(p.ref, 80) }
  // (kept whatever the switch: the worker writes them with BROLL_SIZE / BROLL_SHARED, and a save must not lose the size's
  // full-screen copy — the audit of 1 Jan 2027, fault E; the editor shows them only with the switch on: shownReasons)
  Object.assign(out, sharedReasons(b))
  return out
}

/** (9.4) What the editor shows of why the plan chose a shot and its size's reasons: nothing with the switch off (as today) */
export function shownReasons(i: Pick<AiBrollInfo, 'chose' | 'size'>): { chose: string | null; sizeWhy: string[] | null } {
  if (!brollSharedOn()) return { chose: null, sizeWhy: null }
  return { chose: i.chose || null, sizeWhy: i.size?.why.length ? i.size.why : null }
}

const ID = /^[\w:.-]{1,64}$/
/** (9.4) why the plan chose it, its size's reasons, what each candidate shows as — made safe */
function sharedReasons(b: Record<string, unknown>): Partial<AiBrollInfo> {
  const out: Partial<AiBrollInfo> = {}
  const chose = STR(b.chose, 400).trim()
  if (chose) out.chose = chose
  const z = b.size as Record<string, unknown> | null | undefined
  if (z && typeof z === 'object') {
    const why = (Array.isArray(z.why) ? z.why : []).flatMap(w => (typeof w === 'string' && w.trim() ? [w.trim().slice(0, 120)] : [])).slice(0, 12)
    out.size = { points: NUM(z.points) ?? 0, why, ...(typeof z.full_video === 'string' && /^[0-9a-f-]{36}$/.test(z.full_video) ? { full_video: z.full_video } : {}) }
  }
  const shown = b.shown as Record<string, unknown> | null | undefined
  if (shown && typeof shown === 'object' && !Array.isArray(shown)) {
    const kept = Object.entries(shown).slice(0, 24).flatMap(([ref, v]) => {
      const ids = (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && ID.test(x)).slice(0, 4)
      return ID.test(ref) && ids.length ? [[ref, ids] as const] : []
    })
    if (kept.length) out.shown = Object.fromEntries(kept)
  }
  return out
}

/**
 * (9.4) The notes kept in step with the parts — an Undo brings back a part the note had moved on from: which candidate
 * shows (read from the video the part shows, `shown`) and its size (a Split is a half, a Vertical full; a corner picture
 * or a graphic over the speaker is left as it is). `part`: the note's part now (null: not in the clip — kept as it is,
 * an Undo may bring it back). The same object when nothing changed.
 */
export function followParts(notes: Record<string, AiBrollInfo>, part: (id: string) => { video: string | null; size: 'full' | 'half' | null } | null): Record<string, AiBrollInfo> {
  let out: Record<string, AiBrollInfo> | null = null
  for (const [id, n] of Object.entries(notes)) {
    const p = part(id)
    if (!p || n.kind !== 'video') continue
    let next = n
    if (p.video) {
      const shown = n.shown ?? {}
      const ref = Object.entries(shown).find(([, ids]) => ids.includes(p.video!))?.[0]
      const at = ref === undefined ? -1 : n.alts.findIndex(a => a.ref === ref)
      if (at >= 0 && at !== n.at) next = { ...next, at }
      // (first sight: what shows is the note's pick)
      else if (ref === undefined && !Object.keys(shown).length && n.alts[n.at]) next = { ...next, shown: { [n.alts[n.at].ref]: [p.video] } }
    }
    if (n.format !== 'attached' && n.format !== 'pop') {
      if (p.size === 'half' && n.format !== 'half') next = { ...next, format: 'half' }
      if (p.size === 'full' && n.format === 'half') { const { format: _f, ...rest } = next; next = rest }
    }
    if (next !== n) (out ??= { ...notes })[id] = next
  }
  return out ?? notes
}

/** (9.4) A candidate's video added to what it shows as (a swap, a size change to another file) */
export function withShown(n: AiBrollInfo, ref: string, video: string): AiBrollInfo {
  const ids = n.shown?.[ref] ?? []
  return ids.includes(video) ? n : { ...n, shown: { ...(n.shown ?? {}), [ref]: [...ids, video].slice(-4) } }
}

/** A clip note's AI B-rolls made safe (ids as the database makes them) */
export function cleanAiBrolls(x: unknown): Record<string, AiBrollInfo> {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {}
  const out: Record<string, AiBrollInfo> = {}
  for (const [id, v] of Object.entries(x as Record<string, unknown>).slice(0, 40)) {
    if (!/^[\w-]{1,64}$/.test(id)) continue
    const b = cleanAiBroll(v)
    if (b) out[id] = b
  }
  return out
}

/** The editor's note with its AI B-rolls (only those still in the clip); none: left out */
export function withAiBrolls<L extends object>(layers: L | null, aiBrolls: Record<string, AiBrollInfo>, inClip: (id: string) => boolean): L | { v: 1; rows: string[]; cut: never[]; parts: string[]; aiBrolls: Record<string, AiBrollInfo> } | null {
  const kept = Object.fromEntries(Object.entries(aiBrolls).filter(([id]) => inClip(id)))
  if (!Object.keys(kept).length) return layers
  return { ...(layers ?? { v: 1 as const, rows: [], cut: [], parts: [] }), aiBrolls: kept } as L & { aiBrolls: Record<string, AiBrollInfo> }
}

/** The credit lines of the Commons photos the clip's AI B-rolls show, each once, in time order (`shown`: still in the clip, not hidden) */
export function aiBrollCredits(aiBrolls: Record<string, AiBrollInfo>, shown: (id: string) => boolean): string[] {
  const out: string[] = []
  for (const [id, b] of Object.entries(aiBrolls).sort((x, y) => x[1].start_ms - y[1].start_ms)) {
    // (a photo — also one an AI-enhanced B-roll shows as a zooming shot: its candidate is a photo)
    if ((b.kind !== 'photo' && b.alts[b.at]?.kind !== 'photo') || !shown(id)) continue
    const credit = b.alts[b.at]?.credit
    const line = credit ? `Photo: ${credit}` : ''
    if (line && / · (Wikimedia Commons|Unsplash)$/.test(line) && !out.includes(line)) out.push(line)
  }
  return out
}

/**
 * The part of a wide video the vertical reel shows (0-1): a full-height 9:16 slice centred on `focusX`
 * (its subject, 0 left … 1 right), kept inside the picture; a picture as narrow as the reel, all of it.
 * The same as server/services/brollPick.ts verticalView (the worker's Make my clips), for the editor.
 */
export function brollView(width: number, height: number, focusX: number | null | undefined = 0.5): { x: number; y: number; w: number; h: number } {
  if (!(width > 0 && height > 0) || width / height <= 9 / 16 + 0.001) return { x: 0, y: 0, w: 1, h: 1 }
  const w = (height * 9 / 16) / width
  const fx = Number.isFinite(focusX) ? Math.max(0, Math.min(1, focusX as number)) : 0.5
  const x = Math.max(0, Math.min(1 - w, fx - w / 2))
  return { x: Math.round(x * 10000) / 10000, y: 0, w: Math.round(w * 10000) / 10000, h: 1 }
}

/**
 * The licence page of a Commons photo's credit ("Author · CC BY 4.0 · Wikimedia Commons" → its Creative Commons page),
 * for the editor's credit line and the copied credits (2026-12-28 plan, stage 10); null: no licence named in it
 */
export function licenceLink(credit: string): string | null {
  const part = credit.split(' · ').map(p => p.trim()).find(p => /^(cc[ -]by|cc0|public domain|pdm?\b)/i.test(p))
  if (!part) return null
  const l = part.toLowerCase()
  if (l.startsWith('cc0')) return 'https://creativecommons.org/publicdomain/zero/1.0/'
  if (l.startsWith('public domain') || l.startsWith('pd')) return 'https://creativecommons.org/publicdomain/mark/1.0/'
  const m = /^cc[ -]by(-sa)?(?:[ -](\d(?:\.\d)?))?/.exec(l)
  if (!m) return null
  const v = m[2] ? (m[2].includes('.') ? m[2] : `${m[2]}.0`) : '4.0'
  return `https://creativecommons.org/licenses/${m[1] ? 'by-sa' : 'by'}/${v}/`
}

/** The credits to copy into a post: each photo's line once, with its licence page */
export function creditsToCopy(credits: string[]): string {
  return [...new Set(credits)].map(c => { const l = licenceLink(c); return `Photo: ${c}${l ? ` (${l})` : ''}` }).join('\n')
}
