// The creator's own song going up (Pro edit, TALK_SONG): one file straight to storage, as the style reference goes. Its states are here
// and the page only shows them. A song that is taken off, replaced, or left behind with the page is deleted, until it is sent.
import { checkSongFile } from '@/lib/songRules'

export type SongState = null | {
  name: string; phase: 'uploading' | 'ready' | 'failed'; pct: number; key?: string
  /** What went wrong. Beside a ready song: about the file picked after it, which was not taken */
  error?: string; canRetry?: boolean
}
export interface SongUploadIo {
  onChange(s: SongState): void
  online(): boolean
  /** Where to put it (api/pro-edit/song). Throws with the site's words and status when it says no */
  ask(f: { name: string; type: string; size: number }): Promise<{ key: string; url: string; headers: Record<string, string> }>
  put(url: string, file: File, headers: Record<string, string>, onPct: (n: number) => void, signal: AbortSignal): Promise<void>
  /** Deletes an upload that is not wanted (never waited for) */
  drop(key: string): void
}

export function createSongUpload(io: SongUploadIo) {
  let state: SongState = null, file: File | null = null, going: AbortController | null = null, key: string | null = null, held = false
  const show = (s: SongState) => { state = s; io.onChange(s) }
  /** What went up before goes, finished or not */
  const clear = () => { going?.abort(); going = null; if (key) io.drop(key); key = null }

  async function run() {
    const f = file!, me = going = new AbortController(), mine = () => going === me
    show({ name: f.name, phase: 'uploading', pct: 0 })
    try {
      const at = await io.ask({ name: f.name, type: f.type, size: f.size })
      if (!mine()) return
      key = at.key
      await io.put(at.url, f, at.headers, pct => { if (mine()) show({ name: f.name, phase: 'uploading', pct }) }, me.signal)
      if (mine()) show({ name: f.name, phase: 'ready', pct: 100, key: at.key })
    } catch (e) {
      if (!mine()) return
      const status = (e as { status?: number }).status ?? 0, refused = status >= 400 && status < 500
      show({ name: f.name, phase: 'failed', pct: 0, canRetry: !refused || status === 401 || status === 429,
        error: !io.online() ? 'No internet connection.' : status === 401 ? 'You are signed out. Sign in again, then add your song.'
          : refused ? (e as Error).message : 'Your song did not upload.' })
    }
  }
  return {
    async pick(f: File) {
      if (held) return
      const ok = checkSongFile(f)
      if (!ok.ok) {
        // (a good song is not lost to a wrong file picked after it)
        if (state && state.phase !== 'failed') { show({ ...state, error: ok.error }); return }
        clear(); show({ name: f.name, phase: 'failed', pct: 0, error: ok.error, canRetry: false }); return
      }
      clear(); file = f
      await run()
    },
    async retry() { if (state?.phase === 'failed' && state.canRetry && file) { clear(); await run() } },
    /** Taken off, or the page left */
    remove() { if (held) return; clear(); file = null; show(null) },
    /** While the message goes the song may be the edit's already: nothing here deletes it */
    sending(on: boolean) { held = on },
    sent() { held = false; key = null; going = null; file = null; show(null) },
  }
}
export type SongUpload = ReturnType<typeof createSongUpload>

/** No byte moved for this long: the connection is gone, whatever the browser thinks */
const STALL_MS = 60_000
/** One file put in storage, with its progress. Ends at once when the phone goes offline */
export function putFile(url: string, file: File, headers: Record<string, string>, onPct: (n: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((ok, no) => {
    const xhr = new XMLHttpRequest()
    let timer: ReturnType<typeof setTimeout>
    const end = (e?: Error) => { clearTimeout(timer); window.removeEventListener('offline', lost); signal.removeEventListener('abort', lost); if (e) { no(e); xhr.abort() } else ok() }
    const lost = () => end(new Error('stopped')), alive = () => { clearTimeout(timer); timer = setTimeout(lost, STALL_MS) }
    window.addEventListener('offline', lost); signal.addEventListener('abort', lost)
    xhr.open('PUT', url)
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = e => { alive(); if (e.lengthComputable) onPct(Math.min(99, Math.floor(e.loaded / e.total * 100))) }
    xhr.onload = () => end(xhr.status < 300 ? undefined : new Error(`storage said ${xhr.status}`))
    xhr.onerror = lost
    alive(); xhr.send(file)
  })
}
