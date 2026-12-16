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
}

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
  const alts = (Array.isArray(b.alts) ? b.alts : []).slice(0, 12).flatMap(a => cleanAlt(a) ?? [])
  const at = NUM(b.at), start = NUM(b.start_ms), end = NUM(b.end_ms)
  if (!alts.length || at === null || at < 0 || at >= alts.length || start === null || end === null) return null
  return {
    kind: b.kind === 'photo' ? 'photo' : 'video', start_ms: Math.round(start), end_ms: Math.round(end),
    said: STR(b.said, 400), queries: (Array.isArray(b.queries) ? b.queries : []).flatMap(q => (typeof q === 'string' ? [q.slice(0, 60)] : [])).slice(0, 4),
    ...(typeof b.photo === 'string' && b.photo ? { photo: b.photo.slice(0, 60) } : {}),
    alts, at: Math.round(at),
  }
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
