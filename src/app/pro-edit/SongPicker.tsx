'use client'

// "Add your song" under the message box (TALK_SONG): the creator's own song for an edit where they talk to the camera. One sound file,
// or a video whose sound is used. Its upload: modules/upload/songUpload.ts.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { SONG_ACCEPT, isVideoFile } from '@/lib/songRules'
import { createSongUpload, putFile, type SongState, type SongUpload } from '@/modules/upload/songUpload'

const ROUTE = '/api/pro-edit/song', JSON_TYPE = { 'Content-Type': 'application/json' }

/** page: the chat it is on. A song that was not sent goes when they leave it */
export function useSong(page: string | null): { song: SongState; upload: SongUpload } {
  const [song, setSong] = useState<SongState>(null)
  const upload = useMemo(() => createSongUpload({
    onChange: setSong, online: () => navigator.onLine, put: putFile,
    ask: async f => {
      const r = await fetch(ROUTE, { method: 'POST', headers: JSON_TYPE, body: JSON.stringify(f), signal: AbortSignal.timeout(30_000) }), d = await r.json().catch(() => ({}))
      if (!r.ok) throw Object.assign(new Error(d.error ?? 'Your song did not upload. Try again.'), { status: r.status })
      return d
    },
    // (keepalive: it still goes out when the page is closing)
    drop: key => { void fetch(ROUTE, { method: 'DELETE', headers: JSON_TYPE, body: JSON.stringify({ key }), keepalive: true }).catch(() => {}) },
  }), [])
  useEffect(() => () => upload.remove(), [upload, page])
  // (the browser asks "Leave site?" while it goes up. An upload cut off by leaving leaves nothing in storage)
  const busy = song?.phase === 'uploading'
  useEffect(() => {
    if (!busy) return
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [busy])
  return { song, upload }
}

export function SongPicker({ song, upload, locked, talking = false, reels, isNew, opener, note, kept, inPlan, onVideo }: { /** A video chosen as the song: handed over, and asked about (AddReel.tsx) */ onVideo?: (f: File) => void; /** Opens the same file picker from elsewhere */ opener?: RefObject<(() => void) | null>; /** Its own words under it; null: none */ note?: string | null; /** In place of the button: the song that is in already */ kept?: ReactNode; /** On the plan card: a song that is up is still to be put into the plan */ inPlan?: boolean; /** Reels are cut to it too (REEL_SONG) */ reels?: boolean; isNew?: boolean; song: SongState; upload: SongUpload; /** The edit is known to be of someone talking */ talking?: boolean; /** The message is being sent */ locked: boolean }) {
  const input = useRef<HTMLInputElement>(null), choose = () => input.current?.click(), bad = song?.phase === 'failed'
  useEffect(() => { if (!opener) return; opener.current = () => input.current?.click(); return () => { opener.current = null } }, [opener])
  return (
    <div className="pe-song">
      <input ref={input} type="file" accept={SONG_ACCEPT} hidden aria-label="Song file" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f && onVideo && isVideoFile(f)) onVideo(f); else if (f) void upload.pick(f) }} />
      {!song ? kept ?? <button type="button" className="pe-song-add" onClick={choose} disabled={locked}>Add your song</button> : (
        <div className={`pe-song-file${bad ? ' pe-song-file--bad' : ''}`}>
          <span className="pe-chip-ref">Song</span>
          <span className="pe-song-name">{song.name}</span>
          {song.phase === 'uploading' && <span className="pe-song-pct">{song.pct}%</span>}
          {song.phase === 'ready' && <span className="pe-song-pct">{inPlan ? 'Adding' : 'Added'}</span>}
          <button type="button" className="pe-song-x" aria-label={song.phase === 'uploading' ? 'Stop and remove the song' : 'Remove the song'} disabled={locked} onClick={() => upload.remove()}>×</button>
          {song.phase === 'uploading' && <span className="pe-song-bar" role="progressbar" aria-label="Song upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={song.pct}><i style={{ width: `${song.pct}%` }} /></span>}
        </div>
      )}
      {song?.error && (
        <p className="pe-song-error" role="alert">{song.error}{' '}
          {bad && (song.canRetry ? <button type="button" onClick={() => void upload.retry()}>Try again</button> : <button type="button" onClick={choose}>Choose another file</button>)}</p>
      )}
      {!song?.error && (song?.phase === 'uploading' || note !== null) && <p className="pe-song-note">{song?.phase === 'uploading' ? 'Keep this page open until your song is added.' : note ?? `${talking ? '' : !reels ? 'Plays under your voice when you talk to the camera. ' : isNew ? 'A reel is cut to its beat; when you talk, it plays under your voice. ' : 'Your reel is cut again to its beat. '}Only add music you have the right to use.`}</p>}
    </div>
  )
}
