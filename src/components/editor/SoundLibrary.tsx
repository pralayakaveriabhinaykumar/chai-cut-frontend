'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { SOUND_GROUPS, SOUND_TABS, findSounds, soundUrl, type SoundItem, type SoundKind } from '@/modules/editor/soundCatalog'

const muted = (a: number) => `rgb(var(--ed-fg) / ${a})`
const FAVS_KEY = 'editor.savedSounds'
type Tab = SoundKind | 'saved'
/** The list, once read: the panel opened again shows it at once */
let listed: SoundItem[] | null = null
const NONE: SoundItem[] = []

const length = (s: number) => (s < 1 ? `${s.toFixed(1)}s` : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`)

/**
 * Our own sounds, laid out like the audio panel of other editors: Music by mood, Effects by kind and the ones
 * you saved; a search; listen with the play button (or click the wave to jump), + puts it on the clip at the
 * playhead. Every sound is CC0, so nothing needs to be credited.
 */
export function SoundLibrary({ onAdd, onListen, only, useLabel }: {
  /** Puts a sound on the clip at the playhead (stores it first); rejects with a message */
  onAdd: (item: SoundItem, kind: SoundKind) => Promise<void>
  /** Only this kind, no tabs (Simple Pro mode's "Change the song": music only) */
  only?: SoundKind
  /** The add button's name for what it does here ("Use this song"): instead of "Add … at the playhead" */
  useLabel?: string
  /** A sound starts playing here: the editor's own playback stops */
  onListen?: () => void
}) {
  const [tab, setTab] = useState<Tab>(only ?? 'music')
  const [group, setGroup] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [playing, setPlaying] = useState<string | null>(null)
  const [at, setAt] = useState(0)              // how far the playing sound is, 0–1
  const [adding, setAdding] = useState<string | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState<string[]>([])
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [loaded, setLoaded] = useState<SoundItem[] | null>(listed)
  const [failed, setFailed] = useState(false)  // the list could not be read
  const [tries, setTries] = useState(0)
  const sounds = loaded ?? NONE

  useEffect(() => {
    if (listed) return
    const stopped = new AbortController()
    fetch('/api/audio/library', { signal: stopped.signal })
      .then(async res => {
        const data = res.ok ? await res.json() : null
        if (!Array.isArray(data?.sounds)) throw new Error('no list')
        listed = data.sounds as SoundItem[]
        setLoaded(listed)
      })
      .catch(() => { if (!stopped.signal.aborted) setFailed(true) })
    return () => stopped.abort()
  }, [tries])
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(FAVS_KEY) ?? '[]')
      if (Array.isArray(v)) setSaved(v.filter((id): id is string => typeof id === 'string'))
    } catch { /* storage blocked */ }
  }, [])

  function stop() {
    const a = audioRef.current
    audioRef.current = null
    if (a) { a.onended = a.onerror = a.ontimeupdate = null; a.pause() }
    setPlaying(null); setAt(0)
  }
  useEffect(() => () => { audioRef.current?.pause(); audioRef.current = null }, [])
  // The clip is played in the editor: the sound being listened to stops
  useEffect(() => {
    const onPlay = (e: Event) => { if (e.target instanceof HTMLVideoElement && audioRef.current) stop() }
    document.addEventListener('play', onPlay, true)
    return () => document.removeEventListener('play', onPlay, true)
  }, [])

  // Another tab or group, picked far down the list: start from its top
  useEffect(() => {
    const root = rootRef.current, box = root?.parentElement?.closest('.overflow-y-auto')
    if (root && box && root.getBoundingClientRect().top < box.getBoundingClientRect().top) root.scrollIntoView({ block: 'start' })
  }, [tab, group])

  function play(item: SoundItem, from = 0) {
    stop(); setProblem(null); onListen?.()
    const a = new Audio(soundUrl(item.id))
    audioRef.current = a
    if (from > 0) a.onloadedmetadata = () => { a.currentTime = from * a.duration }
    a.ontimeupdate = () => setAt(a.duration ? a.currentTime / a.duration : 0)
    a.onended = stop
    a.onerror = () => { stop(); setProblem(`${item.name} could not be played. Check your connection.`) }
    setPlaying(item.id); setAt(from)
    a.play().catch(() => { if (audioRef.current === a) stop() })
  }
  function seek(item: SoundItem, to: number) {
    const a = audioRef.current
    if (playing === item.id && a?.duration) { a.currentTime = to * a.duration; setAt(to) } else play(item, to)
  }
  function save(id: string) {
    const next = saved.includes(id) ? saved.filter(x => x !== id) : [id, ...saved]
    setSaved(next)
    try { localStorage.setItem(FAVS_KEY, JSON.stringify(next)) } catch { /* storage blocked: kept until the page closes */ }
  }
  async function add(item: SoundItem) {
    if (adding) return
    stop(); setProblem(null); setAdding(item.id)
    try {
      await onAdd(item, item.kind)
      setAdded(item.id)
      setTimeout(() => setAdded(x => (x === item.id ? null : x)), 1800)
    } catch (e) { setProblem(e instanceof Error ? e.message : 'The sound could not be added.') } finally { setAdding(null) }
  }
  function open(t: Tab) { stop(); setTab(t); setGroup(null); setProblem(null) }

  const searching = !!typed.trim()
  // (a saved sound no longer in the library isn't shown or counted)
  const savedHere = useMemo(() => saved.flatMap(id => sounds.filter(s => s.id === id)), [saved, sounds])
  const groups = tab === 'saved' ? [] : SOUND_GROUPS[tab]
  /** What is listed, in titled parts: by group when all are shown, else one part without a title */
  const parts = useMemo(() => {
    const all = tab === 'saved' ? savedHere : sounds.filter(s => s.kind === tab && (!group || s.group === group))
    if (searching || group || tab === 'saved') return [{ title: '', items: findSounds(all, typed) }]
    return SOUND_GROUPS[tab].map(g => ({ title: g.label, items: all.filter(s => s.group === g.id) }))
  }, [tab, group, typed, searching, savedHere, sounds])
  const none = !!loaded && parts.every(p => !p.items.length)
  // Nothing under this tab for what was typed: say so when the other tab has it
  const other: SoundKind | null = searching && none && tab !== 'saved' ? (tab === 'music' ? 'sfx' : 'music') : null
  const inOther = other ? findSounds(sounds.filter(s => s.kind === other), typed).length : 0

  return (
    <div ref={rootRef} className="flex flex-col" data-testid="sound-library">
      <div className="sticky top-0 z-10 flex flex-col gap-2.5 px-4 pt-3 pb-2.5" style={{ background: 'var(--ed-panel)', borderBottom: `1px solid ${muted(0.07)}` }}>
        <div className="relative">
          <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" style={{ color: muted(0.45) }}>
            <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.8-3.8" />
          </svg>
          <input type="search" value={typed} onChange={e => { stop(); setTyped(e.target.value) }} aria-label="Search sounds"
            placeholder={tab === 'music' ? 'Search music' : tab === 'sfx' ? 'Search effects' : 'Search saved sounds'}
            className="w-full h-9 pl-8 pr-2.5 rounded-lg text-[13px] outline-none focus-visible:shadow-[inset_0_0_0_1.5px_rgb(var(--ed-fg)/0.35)] placeholder:text-[rgb(var(--ed-fg)/0.45)]"
            style={{ background: muted(0.06), color: 'var(--ed-text)' }} />
        </div>

        {!only && <div role="tablist" aria-label="Sound type" className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg" style={{ background: muted(0.05) }}>
          {[...SOUND_TABS.map(t => ({ id: t.kind as Tab, label: t.label })), { id: 'saved' as Tab, label: savedHere.length ? `Saved ${savedHere.length}` : 'Saved' }].map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => open(t.id)}
              className="h-7 rounded-md text-[12px] font-semibold transition-colors"
              style={tab === t.id ? { background: muted(0.13), color: 'var(--ed-text)' } : { color: muted(0.55) }}>
              {t.label}
            </button>
          ))}
        </div>}

        {groups.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={tab === 'music' ? 'Mood' : 'Kind of effect'}>
            {[{ id: null as string | null, label: 'All' }, ...groups].map(g => (
              <button key={g.id ?? 'all'} type="button" aria-pressed={group === g.id} onClick={() => { stop(); setGroup(g.id) }}
                className="h-[26px] px-2.5 rounded-full text-[11.5px] font-medium transition-colors hover:text-[var(--ed-text)]"
                style={group === g.id ? { background: 'var(--ed-text)', color: 'var(--ed-panel)' } : { background: muted(0.07), color: muted(0.7) }}>
                {g.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {problem && <p role="alert" className="px-4 pt-2.5 text-[12px]" style={{ color: '#f87171' }}>{problem}</p>}

      <div className="px-2 pb-3">
        {parts.map(p => p.items.length > 0 && (
          <section key={p.title || 'list'} aria-label={p.title || 'Sounds'}>
            {p.title && <h3 className="px-2 pt-3.5 pb-1 text-[12px] font-semibold" style={{ color: muted(0.6) }}>{p.title}</h3>}
            <ul className={p.title ? undefined : 'pt-2'}>
              {p.items.map(item => (
                <Row key={item.id} item={item} at={playing === item.id ? at : null} saved={saved.includes(item.id)}
                  state={adding === item.id ? 'adding' : added === item.id ? 'added' : null} busy={!!adding}
                  onPlay={() => (playing === item.id ? stop() : play(item))} onSeek={to => seek(item, to)}
                  onSave={() => save(item.id)} onAdd={() => void add(item)} useLabel={useLabel} />
              ))}
            </ul>
          </section>
        ))}
        {!loaded && (
          <div className="px-4 py-10 text-center text-[12.5px]" style={{ color: muted(0.55) }} role="status">
            {failed ? (
              <>
                The sounds could not be loaded.
                <button type="button" onClick={() => { setFailed(false); setTries(n => n + 1) }} className="block mx-auto mt-2 font-semibold underline underline-offset-2" style={{ color: 'var(--ed-text)' }}>
                  Try again
                </button>
              </>
            ) : 'Loading sounds…'}
          </div>
        )}
        {none && (
          <div className="px-4 py-10 text-center text-[12.5px]" style={{ color: muted(0.55) }}>
            {tab === 'saved' && !searching ? 'Press the star on a sound to keep it here.' : (
              <>
                No sounds for “{typed.trim()}”.
                {inOther > 0 && other && (
                  <button type="button" onClick={() => open(other)} className="block mx-auto mt-2 font-semibold underline underline-offset-2" style={{ color: 'var(--ed-text)' }}>
                    Show {inOther} in {other === 'music' ? 'Music' : 'Effects'}
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {loaded && !none && <p className="px-2 pt-3 text-[11px]" style={{ color: muted(0.45) }}>All sounds are free to use in your videos. No credit needed.</p>}
      </div>
    </div>
  )
}

/** One sound: play, name and length over its wave (the played part is lit), save, add */
function Row({ item, at, saved, state, busy, onPlay, onSeek, onSave, onAdd, useLabel }: {
  item: SoundItem; at: number | null; saved: boolean; state: 'adding' | 'added' | null; busy: boolean
  onPlay: () => void; onSeek: (to: number) => void; onSave: () => void; onAdd: () => void; useLabel?: string
}) {
  const on = at != null
  return (
    <li className="group flex items-center gap-2.5 px-2 py-1.5 rounded-lg transition-colors hover:bg-[rgb(var(--ed-fg)/0.05)]" style={on ? { background: muted(0.07) } : undefined}>
      <button type="button" onClick={onPlay} aria-label={on ? `Stop ${item.name}` : `Play ${item.name}`}
        className="shrink-0 grid place-items-center w-8 h-8 rounded-full transition-colors hover:bg-[rgb(var(--ed-fg)/0.18)]" style={{ background: muted(0.1), color: 'var(--ed-text)' }}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          {on ? <><rect x="5" y="4" width="5" height="16" rx="1" /><rect x="14" y="4" width="5" height="16" rx="1" /></> : <path d="M7 4v16l13-8z" />}
        </svg>
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 truncate text-[13px] font-medium" style={{ color: 'var(--ed-text)' }} title={item.name}>{item.name}</span>
          <span className="shrink-0 ml-auto text-[11px] tabular-nums" style={{ color: muted(0.5) }}>{length(item.seconds)}</span>
        </div>
        {/* (a mouse shortcut: the play button does the same for the keyboard) */}
        <svg viewBox="0 0 144 14" preserveAspectRatio="none" className="block w-full h-3.5 mt-0.5 cursor-pointer" aria-hidden="true"
          onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onSeek(Math.max(0, Math.min(0.98, (e.clientX - r.left) / r.width))) }}>
          <rect width="144" height="14" fill="transparent" />
          {item.wave.map((h, i) => <rect key={i} x={i * 4 + 0.75} width="2.5" y={7 - h * 0.07} height={h * 0.14} rx="0.8" fill={on && i / item.wave.length < at ? 'var(--accent)' : muted(0.22)} />)}
        </svg>
      </div>
      <button type="button" onClick={onSave} aria-pressed={saved} aria-label={saved ? `Remove ${item.name} from saved` : `Save ${item.name}`} title={saved ? 'Saved' : 'Save'}
        className={`shrink-0 grid place-items-center w-7 h-7 rounded-md transition-opacity hover:bg-[rgb(var(--ed-fg)/0.08)] focus-visible:opacity-100 ${saved ? '' : 'opacity-40 group-hover:opacity-100'}`} style={{ color: 'var(--ed-text)' }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" /></svg>
      </button>
      <button type="button" onClick={onAdd} disabled={busy} aria-label={state === 'added' ? `${item.name} added` : useLabel ? `${useLabel}: ${item.name}` : `Add ${item.name} at the playhead`} title={useLabel ?? 'Add at the playhead'} data-sound-use={item.id}
        className="shrink-0 grid place-items-center w-7 h-7 rounded-full transition-colors hover:bg-[rgb(var(--ed-fg)/0.22)] disabled:cursor-default" style={{ background: muted(0.12), color: 'var(--ed-text)' }}>
        {state === 'adding'
          ? <span className="w-3 h-3 rounded-full border-[1.5px] border-current border-t-transparent animate-spin" aria-hidden="true" />
          : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={state === 'added' ? 'M5 12.5l4.5 4.5L19 7.5' : 'M12 5v14M5 12h14'} /></svg>}
      </button>
    </li>
  )
}
