/**
 * Spec 015 stage 3 (FR-18): the editing copy in pieces. Pure maths shared by the website's copy-pieces API
 * and the editor's piece map (useCopyPieces). The worker (copy lane) uses the same grid:
 * pieces are 60 000 ms long, aligned at multiples of 60 000 from 0 (the last one shorter); a clip asks
 * for every piece overlapping [clip start − 30 s, clip end + 30 s]; heights 1080 (default) or 720 (slow
 * connection). A piece covers the original's times [start_ms, end_ms) and its own time 0 is start_ms on
 * the original, so original time = start_ms + piece time.
 *
 * Switch: COPY_MODE (server) / NEXT_PUBLIC_COPY_MODE (browser). Unset or 'full' = today (one whole-video
 * copy, the editor plays it or the original); only 'range' turns pieces on.
 */

export const PIECE_MS = 60_000
export const CLIP_PAD_MS = 30_000
export const COPY_HEIGHTS = [1080, 720] as const
export type CopyHeight = (typeof COPY_HEIGHTS)[number]
/** Below this many Mbit/s (navigator.connection.downlink) the lighter 720 piece is asked for */
export const SLOW_MBPS = 6
/** Most pieces one POST queues (10 min of video): the editor asks again as the playhead moves */
export const MAX_PIECES_PER_REQUEST = 10

export type CopyMode = 'full' | 'range'
export type PieceStatus = 'queued' | 'making' | 'ready' | 'failed'

export interface PieceSpan { start_ms: number; end_ms: number }
export interface Piece extends PieceSpan { height: number; status: PieceStatus; url?: string }

export function copyMode(v: string | undefined | null): CopyMode {
  return v === 'range' ? 'range' : 'full'
}

/** Every grid piece overlapping [from, to), kept inside [0, duration]: nothing below 0 or past the end */
export function piecesForRange(fromMs: number, toMs: number, durationMs: number): PieceSpan[] {
  if (![fromMs, toMs, durationMs].every(Number.isFinite) || durationMs <= 0) return []
  const from = Math.max(0, fromMs)
  const to = Math.min(durationMs, toMs)
  if (to <= from) return []
  const out: PieceSpan[] = []
  for (let s = Math.floor(from / PIECE_MS) * PIECE_MS; s < to; s += PIECE_MS) {
    out.push({ start_ms: s, end_ms: Math.min(s + PIECE_MS, durationMs) })
  }
  return out
}

/** What a clip asks for: its range ± 30 s, inside the video */
export function clipCopyRange(clipStartMs: number, clipEndMs: number, durationMs: number): { from_ms: number; to_ms: number } {
  return { from_ms: Math.max(0, clipStartMs - CLIP_PAD_MS), to_ms: Math.min(durationMs, clipEndMs + CLIP_PAD_MS) }
}

/** How far a piece is from a time (0 when it holds it) */
function distance(p: PieceSpan, atMs: number): number {
  if (atMs < p.start_ms) return p.start_ms - atMs
  if (atMs >= p.end_ms) return atMs - p.end_ms + 1
  return 0
}

/** The pieces nearest the playhead first (the one holding it, then its neighbours, closest first) */
export function nearestFirst<T extends PieceSpan>(pieces: T[], atMs: number): T[] {
  return pieces
    .map((p, i) => ({ p, i, d: distance(p, atMs) }))
    .sort((a, b) => a.d - b.d || a.p.start_ms - b.p.start_ms || a.i - b.i)
    .map(x => x.p)
}

/** The ready piece holding a time ([start, end)), the wanted height first, else the other; null = the original */
export function pieceAt<T extends Piece>(pieces: T[], ms: number, height: number): T | null {
  let other: T | null = null
  for (const p of pieces) {
    if (p.status !== 'ready' || !p.url || ms < p.start_ms || ms >= p.end_ms) continue
    if (p.height === height) return p
    other ??= p
  }
  return other
}

/** Original time (ms) → the piece's own time (s); never negative */
export function pieceTimeS(originalMs: number, p: PieceSpan): number {
  return Math.max(0, originalMs - p.start_ms) / 1000
}

/** The piece's own time (s) → original time (s) */
export function originalTimeS(pieceS: number, p: PieceSpan): number {
  return p.start_ms / 1000 + pieceS
}

/** 720 on a slow connection (< 6 Mbit/s), else 1080. Unknown or 0 (the browser doesn't say) = 1080 */
export function wantedHeight(downlinkMbps: number | null | undefined): CopyHeight {
  return typeof downlinkMbps === 'number' && Number.isFinite(downlinkMbps) && downlinkMbps > 0 && downlinkMbps < SLOW_MBPS ? 720 : 1080
}

/** The device copy's key in browser storage (OPFS): videoId:start:end:height */
export function opfsKey(videoId: string, startMs: number, endMs: number, height: number): string {
  return `${videoId}:${Math.round(startMs)}:${Math.round(endMs)}:${height}`
}

/** The OPFS file name for that key (no ':' '/' or '\\' in it) */
export function opfsFileName(videoId: string, startMs: number, endMs: number, height: number): string {
  return `copy_${opfsKey(videoId, startMs, endMs, height).replace(/[:/\\]/g, '_')}.mp4`
}

export function pieceKey(p: PieceSpan & { height: number }): string {
  return `${p.start_ms}:${p.end_ms}:${p.height}`
}

/** A POST body: whole ms, 0 ≤ from < to, height 1080 (default) or 720, at_ms (the playhead) defaults to from */
export function parsePieceRange(body: unknown): { from_ms: number; to_ms: number; height: CopyHeight; at_ms: number } | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : null)
  const from = num(b.from_ms), to = num(b.to_ms)
  if (from === null || to === null || from < 0 || to <= from) return null
  const height = b.height === undefined ? 1080 : b.height
  if (height !== 1080 && height !== 720) return null
  const at = num(b.at_ms)
  return { from_ms: from, to_ms: to, height, at_ms: at === null ? from : Math.max(0, at) }
}

/** Grid pieces with no row yet at this height (a failed one is asked again), nearest the playhead first, capped */
export function missingPieces(grid: PieceSpan[], rows: Array<PieceSpan & { height: number; status: string }>, height: number, atMs: number): PieceSpan[] {
  const have = new Set(rows.filter(r => r.height === height && r.status !== 'failed').map(r => `${r.start_ms}:${r.end_ms}`))
  return nearestFirst(grid.filter(p => !have.has(`${p.start_ms}:${p.end_ms}`)), atMs).slice(0, MAX_PIECES_PER_REQUEST)
}

// ── T033: which source the editor's player shows ──

/** What the main video is playing: the original (or today's whole copy), or one piece */
export type Source = { kind: 'original' } | { kind: 'piece'; url: string; start_ms: number; end_ms: number; height: number }
/** Playing, this close to a piece's end the next source is loaded (the file must not run out: 'ended') */
export const END_MARGIN_MS = 350
/** Playing on the original, a ready piece with less left than this isn't worth a reload */
const MIN_SWITCH_MS = 2_000

const asSource = (p: Piece): Source => ({ kind: 'piece', url: p.url!, start_ms: p.start_ms, end_ms: p.end_ms, height: p.height })

/**
 * The source to switch to, or null to keep the current one. Keeps a playing piece while it holds the
 * playhead (a switch reloads the file); near its end, playing, moves on to the next ready piece or the
 * original; a seek outside it re-chooses; paused, the wanted height wins.
 */
export function decideSource(pieces: Piece[], atMs: number, height: number, current: Source, o: { playing: boolean; durationMs: number }): Source | null {
  const target = pieceAt(pieces, atMs, height)
  if (current.kind === 'piece') {
    const still = pieces.find(p => p.status === 'ready' && p.url === current.url)
    const holds = !!still && atMs >= current.start_ms && atMs < current.end_ms
    if (holds) {
      const atEnd = current.end_ms >= o.durationMs
      if (o.playing && !atEnd && atMs >= current.end_ms - END_MARGIN_MS) {
        const next = pieceAt(pieces, current.end_ms, height)
        return next ? asSource(next) : { kind: 'original' }
      }
      if (!o.playing && target && target.height === height && current.height !== height) return asSource(target)
      return null
    }
    return target ? asSource(target) : { kind: 'original' }
  }
  if (!target) return null
  if (o.playing && target.end_ms - atMs < MIN_SWITCH_MS && target.end_ms < o.durationMs) return null
  return asSource(target)
}

/** What to ask for when the playhead is somewhere nothing was asked for yet (an edge dragged out, a jump) */
export function nextAsk(asked: Array<{ from_ms: number; to_ms: number }>, atMs: number, durationMs: number): { from_ms: number; to_ms: number } | null {
  if (!(atMs >= 0 && atMs < durationMs)) return null
  if (asked.some(a => atMs >= a.from_ms && atMs < a.to_ms)) return null
  return { from_ms: Math.max(0, atMs - CLIP_PAD_MS), to_ms: Math.min(durationMs, atMs + 3 * CLIP_PAD_MS) }
}
