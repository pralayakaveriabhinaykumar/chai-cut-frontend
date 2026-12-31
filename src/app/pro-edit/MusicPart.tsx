'use client'

// The Music part of the plan card (SONG_PICKS): their own song first, then songs that would suit, by name only (they have the file, or
// they do not: nothing is played or linked here), then the library's songs behind "No song yet?". Nothing in it has to be used.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { SongState, SongUpload } from '@/modules/upload/songUpload'
import type { PlanMusic, SongFit } from '@/server/services/planMusic'
import { VideoAsSong, reelToPlan } from './AddReel'
import { SongPicker } from './SongPicker'

/** The song of the page (useSong), shared by the message box and the card */
export interface SongDesk { song: SongState; upload: SongUpload; /** The plan is read again */ onChanged: () => Promise<unknown> | void; /** There is no reel to copy yet: of a video chosen as the song it is asked whether it is one (REF_FOLLOW) */ asksReel?: boolean }

/** Why the edit cannot start this moment. Null: it can */
export const songWaits = (s: SongState): string | null => !s ? null : s.phase === 'failed' ? 'Your song was not added. Try it again, or remove it.' : s.phase === 'uploading' ? 'Your song is still uploading. Wait a moment, then start.' : 'Your song is not in the plan yet. Wait a moment, try it again, or remove it.'

const NOTE = 'Only add music you have the right to use.'
const FIRST: Record<PlanMusic['plays'], string> = {
  beat: `Your reel is cut to its beat. ${NOTE}`, voice: `It plays low, under what is said. ${NOTE}`,
  dance: `Their dance keeps its own sound. Add a song only to have it in place of that sound; the steps may not match it. ${NOTE}`,
}

export function MusicPart({ chatId, round, music, desk, reel, reels, sound, library, chosen, disabled }: {
  chatId: string; round?: number; music: PlanMusic; desk: SongDesk
  /** Is the song of their reference reel used? The question, whether it is a yes now, and what is heard with that answer */ reel?: ReactNode; reels?: boolean; sound?: string
  /** The songs of ours to choose from, when the plan asks that; and the one tapped, when it is not our pick */ library?: ReactNode; chosen?: string; disabled?: boolean
}) {
  const { song, upload, onChanged } = desk, has = music.song, hearing = !!has?.hearing && !song
  const [heard, setHeard] = useState<SongFit | null>(null), fit = has?.fit ?? heard
  // (looked for beside the card for three minutes at the most; nothing waits for it, and it may never come)
  useEffect(() => {
    if (!hearing) return
    setHeard(null)
    let n = 0
    const t = setInterval(async () => {
      if (++n > 45) { clearInterval(t); return }
      const r = await fetch(`/api/pro-edit/${chatId}/song`).then(x => x.ok ? x.json() : null).catch(() => null) as { fit: SongFit | null; hearing: boolean } | null
      if (off || !r) return
      if (r.fit) setHeard(r.fit)
      if (r.fit || !r.hearing) clearInterval(t)
    }, 4000)
    let off = false
    return () => { off = true; clearInterval(t) }
  }, [hearing, chatId])
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [told, setTold] = useState('')
  const open = useRef<(() => void) | null>(null), box = useRef<HTMLElement>(null), tried = useRef<string | null>(null), gone = useRef(false)

  async function put(method: 'POST' | 'DELETE', more: object): Promise<boolean> {
    setBusy(true); setError(null); upload.sending(true)
    const res = await fetch(`/api/pro-edit/${chatId}/song`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...more, round: round ?? 0 }) }).catch(() => null)
    if (res?.ok) { if (method === 'POST') upload.sent(); else upload.sending(false); await onChanged() }
    else {
      upload.sending(false)
      setError((await res?.json().catch(() => null))?.error ?? 'That did not work. Check your internet, then try again.')
      // (the plan was changed or started somewhere else: that is shown)
      if (res?.status === 409) void onChanged()
    }
    setBusy(false)
    return !!res?.ok
  }
  const add = async () => { if (song?.phase === 'ready' && await put('POST', { song: { key: song.key, name: song.name } })) setTold(`Your song is added: ${song.name}`) }
  // (uploaded: it goes into the plan by itself, once. What failed is theirs to try again)
  useEffect(() => {
    if (song?.phase !== 'ready' || tried.current === song.key) return
    tried.current = song.key ?? null
    void add()
  })
  useEffect(() => { if (song?.phase !== 'ready') setError(null) }, [song?.phase])
  async function takeOut() {
    if (!await put('DELETE', {})) return
    setTold('Your song is taken out.'); gone.current = true
  }
  // (the button they pressed is gone: on to the one in its place)
  useEffect(() => { if (gone.current && !busy && !music.song) { gone.current = false; box.current?.querySelector<HTMLElement>('.pe-song-add')?.focus() } })

  const [film, setFilm] = useState<File | null>(null), [pct, setPct] = useState<number | null>(null), going = useRef<AbortController | null>(null)
  useEffect(() => () => going.current?.abort(), [])
  async function copy(file: File) {
    const me = going.current = new AbortController()
    setBusy(true); setError(null); setPct(0); setFilm(null)
    const bad = await reelToPlan(chatId, round, file, true, setPct, me.signal, () => { void onChanged() })
    if (me.signal.aborted) return
    setError(bad); setPct(null); setBusy(false)
  }
  const locked = busy || !!disabled, pending = !!song
  return (
    <section ref={box} className="mu" aria-label="Music" data-plan-music>
      <h2>Music</h2>
      {!has && !pending && reel}
      {film && <VideoAsSong name={film.name} locked={locked} onCancel={() => setFilm(null)} onSong={() => { void upload.pick(film); setFilm(null) }} onCopy={() => void copy(film)} />}
      {pct !== null && <p className="mu-line" role="status">Adding the reel to copy, {pct}%. Then I make a new plan with it.</p>}
      <SongPicker onVideo={desk.asksReel ? setFilm : undefined} song={song} upload={upload} locked={locked} opener={open} note={has && !song ? null : FIRST[music.plays]} inPlan
        kept={has && !song ? <span className="pe-song-file"><span className="pe-chip-ref">Song</span><span className="pe-song-name">{has.name}</span>
          <button type="button" className="mu-change" disabled={locked} onClick={() => open.current?.()} aria-label="Change your song">Change</button>
          <button type="button" className="pe-song-x" disabled={locked} onClick={takeOut} aria-label="Take your song out">×</button></span> : undefined} />
      {error && <p className="pe-song-error" role="alert">{error}{song?.phase === 'ready' && <> <button type="button" disabled={locked} onClick={add}>Try again</button></>}</p>}
      {has && !pending && <p className="mu-line">{has.line}</p>}
      {has && !pending && <div role="status" data-song-fit>{fit && <p className="mu-line">{fit.line}{fit.try && ` ${fit.try}`}</p>}</div>}
      {has && pending && <p className="mu-line">{song.phase === 'failed' ? `“${has.name}” is still in the plan.` : `It takes the place of “${has.name}”.`}</p>}
      {!has && !reels && music.tunes.length > 0 && (
        <div className="mu-tunes">
          <h3 id="mu-tunes">{music.tunes.length === 1 ? 'A song that would suit this' : 'Songs that would suit this'}</h3>
          <p>I only know their names. To use one, you need to have the song yourself, as a file.</p>
          <ul aria-labelledby="mu-tunes">{music.tunes.map(t => (
            <li key={`${t.title} ${t.by}`}>
              <div><b>{t.title}</b><small>{t.by}{t.film ? ` · ${t.film}` : ''}</small>{t.why && <span>{t.why}</span>}</div>
              <button type="button" className="pe-song-add" disabled={locked || song?.phase === 'uploading'} onClick={() => open.current?.()} aria-label={`Upload ${t.title}`}>Upload this one</button>
            </li>
          ))}</ul>
        </div>
      )}
      {!has && <p className="mu-now" data-music-now><span>If you add nothing:</span> {chosen ? `“${chosen}”, from our library` : sound ?? music.now}</p>}
      {!has && library && <details className="mu-library"><summary>No song yet?</summary>{library}</details>}
      <span className="mu-told" role="status">{told}</span>
    </section>
  )
}
