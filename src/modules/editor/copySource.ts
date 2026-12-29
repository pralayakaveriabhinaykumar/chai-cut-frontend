/**
 * Spec 015 stage 3 (T033/T034): playing a piece of the editing copy in the editor's ONE main <video>
 * without changing what the rest of the editor sees.
 *
 * Everything in the editor (the clock, captions, cuts, B-roll, transitions: 75+ places) reads and sets
 * the main video's `currentTime` in the ORIGINAL's seconds. A piece's own time 0 is `start_ms` on the
 * original. So while a piece plays, the element gets its own `currentTime` / `duration` accessors that
 * translate: reading gives original time (piece time + start), setting takes original time. Nothing
 * else changes. With COPY_MODE unset nothing here is ever installed (the hook does nothing).
 *
 * A time set outside the piece (a seek elsewhere) is handed to `onOutside` (the hook swaps the source);
 * while a swap is loading, reading gives the time it is going to, never the new file's 0.
 */

const NATIVE = (() => {
  if (typeof HTMLMediaElement === 'undefined') return null
  const t = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
  const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'duration')
  return t && d ? { t, d } : null
})()

export interface MediaLike { currentTime: number; readonly duration: number; dataset?: DOMStringMap; currentSrc?: string; src?: string }

export interface OffsetState {
  /** The piece's start on the original, s (0 = the original itself, only while a swap back is loading) */
  offsetS: number
  /** The piece's end on the original, s (Infinity for the original) */
  endS: number
  /** The original's length, s (what `duration` reads), or null = the file's own */
  durationS: number | null
  /** Set while a new file loads: reads give this time */
  pendingS: number | null
  onOutside?: (originalS: number) => void
}

const states = new WeakMap<object, OffsetState>()

/** The accessors of the element's class (the real ones for a <video>; a fake's own in tests) */
function nativeOf(el: object): { t: PropertyDescriptor; d: PropertyDescriptor } {
  if (NATIVE && typeof HTMLMediaElement !== 'undefined' && el instanceof HTMLMediaElement) return NATIVE
  let p = Object.getPrototypeOf(el)
  while (p) {
    const t = Object.getOwnPropertyDescriptor(p, 'currentTime'), d = Object.getOwnPropertyDescriptor(p, 'duration')
    if (t && d) return { t, d }
    p = Object.getPrototypeOf(p)
  }
  throw new Error('not a media element')
}

export function offsetOf(el: object): OffsetState | null {
  return states.get(el) ?? null
}

/** Puts the translating accessors on the element (or updates them): its times are the original's from now */
export function installOffset(el: object, s: OffsetState): void {
  const had = states.get(el)
  states.set(el, s)
  if (had) return
  const n = nativeOf(el)
  Object.defineProperty(el, 'currentTime', {
    configurable: true,
    get(this: object) {
      const st = states.get(this)!
      if (st.pendingS !== null) return st.pendingS
      return (n.t.get!.call(this) as number) + st.offsetS
    },
    set(this: object, v: number) {
      const st = states.get(this)!
      // (loading: a seek moves where it goes; once the file has loaded, the other 'loadedmetadata' listeners'
      // own seeks — useSync's jump to the clip start — are not the user's: ignored until the swap lands)
      if (st.pendingS !== null) { if (!(((this as { readyState?: number }).readyState ?? 0) >= 1)) st.pendingS = v; return }
      const nativeDur = n.d.get!.call(this) as number
      const local = v - st.offsetS
      // (outside the piece: another source; the last 1 ms of a piece belongs to it, as pieceAt's [start, end))
      if ((v < st.offsetS - 1e-6 || v >= st.endS) && st.onOutside) { st.onOutside(v); return }
      n.t.set!.call(this, Math.max(0, Number.isFinite(nativeDur) ? Math.min(nativeDur, local) : local))
    },
  })
  Object.defineProperty(el, 'duration', {
    configurable: true,
    get(this: object) {
      const st = states.get(this)!
      return st.durationS ?? (n.d.get!.call(this) as number) + st.offsetS
    },
  })
}

/** Takes the accessors off: the element's own times again (the original playing) */
export function removeOffset(el: object): void {
  if (!states.has(el)) return
  states.delete(el)
  delete (el as { currentTime?: unknown }).currentTime
  delete (el as { duration?: unknown }).duration
}

/** Sets the element's file time directly, past the translation (the piece's own seconds) */
export function setNativeTime(el: object, localS: number): void {
  nativeOf(el).t.set!.call(el, localS)
}

/**
 * The original's link of the main video, even while a piece plays: the hidden helper players (warm-up,
 * transition stills) seek in the original's seconds, so they must load the original
 */
export function originalSrcOf(el: MediaLike): string {
  return el.dataset?.copyOriginal || el.currentSrc || el.src || ''
}

// ── T034: the exact frame when paused ──────────────────────────────────────────

const stills = new WeakMap<object, HTMLVideoElement>()

/** A hidden original <video> parked on the paused playhead's exact frame, when one is ready; else null */
export function exactFrameFor(main: object | null | undefined): HTMLVideoElement | null {
  return main ? stills.get(main) ?? null : null
}

export function setExactFrame(main: object, still: HTMLVideoElement | null): void {
  if (still) stills.set(main, still)
  else stills.delete(main)
}

/** Whether the still may be shown: main paused, not seeking or dragged, on a piece, and the still on the same moment */
export function stillShowable(s: { paused: boolean; seeking: boolean; scrubbing: boolean; onPiece: boolean; mainS: number; stillS: number; stillSeeking: boolean; stillReady: boolean }): boolean {
  return s.paused && !s.seeking && !s.scrubbing && s.onPiece && !s.stillSeeking && s.stillReady && Math.abs(s.mainS - s.stillS) < 0.0005
}
