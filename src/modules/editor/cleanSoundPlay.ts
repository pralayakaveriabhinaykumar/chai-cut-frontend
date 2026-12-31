/**
 * Clean sound in the editor's preview: the cleaned file heard in place of the video's own sound, in step with it.
 *
 * The main video's volume and mute are set from many places (sections, frames, transitions, Record voice). So, as copySource.ts does
 * for time, the element gets `volume` and `muted` accessors of its own: everyone reads and sets what the clip's sound should be, and
 * here it goes to whichever of the two is heard. Outside the cleaned stretch, or while the cleaned file cannot play, that is the
 * video itself: never silence. Nothing here is ever installed on a clip without cleaned sound.
 */
export interface CleanedFile { url: string; start_ms: number; end_ms: number; before_lufs?: number | null; after_lufs?: number | null }
/** before / after: the listen in the panel, both at the same loudness (louder must not simply sound better); null: as it is */
export type Listen = 'before' | 'after' | null

/** How far each of the two is turned down for the listen: the louder one, to the other's loudness */
export function listenGains(f: Pick<CleanedFile, 'before_lufs' | 'after_lufs'>): { before: number; after: number } {
  const d = Number(f.after_lufs) - Number(f.before_lufs)
  if (f.after_lufs == null || f.before_lufs == null || !Number.isFinite(d)) return { before: 1, after: 1 }
  return { before: Math.min(1, 10 ** (d / 20)), after: Math.min(1, 10 ** (-d / 20)) }
}

/** What to do about the cleaned file being `drift` seconds behind (+) or ahead of the video: jump, or play a hair faster or slower */
export function stepFor(drift: number, rate: number): { jump: boolean; rate: number } {
  if (Math.abs(drift) > 0.12) return { jump: true, rate }
  return { jump: false, rate: Math.abs(drift) < 0.012 ? rate : rate * (1 + Math.max(-0.04, Math.min(0.04, drift * 0.8))) }
}

type El = HTMLMediaElement
const native = (el: object, key: 'volume' | 'muted'): PropertyDescriptor => {
  for (let p = Object.getPrototypeOf(el); p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, key)
    if (d) return d
  }
  throw new Error('not a media element')
}
export interface Playing { listen(how: Listen): void; stop(): void }

/** Plays `file` in place of `el`'s own sound until stop(), which leaves the element exactly as it would have been without it */
export function playCleaned(el: El, file: CleanedFile, make: () => El = () => new Audio()): Playing {
  const vol = native(el, 'volume'), mut = native(el, 'muted')
  const want = { volume: el.volume, muted: el.muted }
  const gains = listenGains(file)
  const a = make()
  a.preload = 'auto'
  a.src = file.url
  // late: how long this browser takes to find a place while playing; it is sent that much further
  let how: Listen = null, broken = false, raf = 0, late = 0, jumped = false

  const place = () => el.currentTime - file.start_ms / 1000
  const here = () => !broken && how !== 'before' && place() >= 0 && el.currentTime * 1000 < file.end_ms
  // (while it is still finding its place it keeps going, and the video is heard)
  const has = () => here() && a.readyState >= 2 && !a.seeking
  const apply = () => {
    const on = has() && (el.paused || !a.paused)
    vol.set!.call(el, Math.max(0, Math.min(1, want.volume * (how === 'before' ? gains.before : 1))))
    mut.set!.call(el, on || want.muted)
    a.volume = Math.max(0, Math.min(1, want.volume * (how === 'after' ? gains.after : 1)))
    a.muted = !on || want.muted
  }
  const sync = () => {
    if (here() && !el.paused && !el.seeking) {
      if (has() || a.paused) {
        const drift = place() - a.currentTime, s = stepFor(drift, el.playbackRate)
        if (jumped && !a.paused) late = Math.max(0, Math.min(1, late + drift))
        jumped = a.paused || s.jump
        if (jumped) { a.currentTime = place() + late; a.playbackRate = el.playbackRate } else if (a.playbackRate !== s.rate) a.playbackRate = s.rate
      }
      // (a browser that will not start it: the video's own sound goes on)
      if (a.paused) a.play().then(apply, (e: Error) => { if (e?.name !== 'AbortError') broken = true; apply() })
    } else if (!a.paused) a.pause()
    apply()
  }
  const tick = () => { sync(); raf = el.paused ? 0 : requestAnimationFrame(tick) }
  const go = () => { if (!raf) tick(); else sync() }
  const failed = () => { broken = true; sync() }
  const events = ['play', 'playing', 'pause', 'seeking', 'seeked', 'ratechange', 'waiting', 'emptied'] as const
  for (const e of events) el.addEventListener(e, go)
  a.addEventListener('canplay', go)
  a.addEventListener('error', failed)

  Object.defineProperty(el, 'volume', { configurable: true, get: () => want.volume, set: (v: number) => { want.volume = v; apply() } })
  Object.defineProperty(el, 'muted', { configurable: true, get: () => want.muted, set: (v: boolean) => { want.muted = v; apply() } })
  // (started in the press itself, not at the event after it: a phone lets sound begin only there)
  el.play = () => { const r = Object.getPrototypeOf(el).play.call(el) as Promise<void>; go(); return r }
  go()
  return {
    listen(next) { how = next; sync() },
    stop() {
      if (raf) cancelAnimationFrame(raf)
      for (const e of events) el.removeEventListener(e, go)
      a.removeEventListener('canplay', go)
      a.removeEventListener('error', failed)
      a.pause()
      a.removeAttribute('src')
      delete (el as Partial<El>).play
      delete (el as Partial<El>).volume
      delete (el as Partial<El>).muted
      el.volume = want.volume
      el.muted = want.muted
    },
  }
}
