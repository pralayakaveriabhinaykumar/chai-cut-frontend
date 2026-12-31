'use client'

// "Edit video" for a reel cut to music (REEL_PANEL=on): its shots on a timeline over the beats of its song, its words and its song, changed by
// hand and seen at once. Save makes a new version in the same chat; the one before it stays. What a change does is in reelCuts.ts.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import './reel-panel.css'
import { beatsIn, changesOf, cutAt, fewest, firstDraft, freeFor, fxOf, heardIn, laid, mostOf, move, nudge, roomOf, sameDraft, secs, ownLook, pickSong, sendSong, songOf, setFx, setLook, setReelLook, setSpeed, setWay, slideTo, spanOf, speedOf, speedWhy, startOf, swap, takeOut, titlesIn, totalOf, trim, wayOf, wrongIn, SLOWEST, type Done, type Draft, type DraftTitle, type Laid, type ReelPanel, type Spot } from './reelCuts'
import { EFFECTS, FIRST_WAYS, SPEEDS, WAYS, fxName, fxWhy, lookOf, wayName, withFx } from './reelFx'
import type { SongState, SongUpload } from '@/modules/upload/songUpload'
import { SongPicker, useSong } from './SongPicker'
import { ReelPreview, Thumb, type Player } from './ReelPreview'

interface Open { songs?: Record<string, string | null>; own_song?: boolean; edit_id: string; of: string; panel: ReelPanel; video_url: string | null; song_url: string | null; clips: Record<string, string | null>; pictures: Record<string, string | null> }
type Tab = 'shots' | 'words' | 'colour' | 'song'
const clock = (f: number) => { const s = Math.max(0, f / 30); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` }
const nice = (t: string) => { const s = t.replace(/-/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1) }
const FONT = (f: string) => f.replace(/-.*/, '').replace(/([a-z])([A-Z])/g, '$1 $2')
const COLORS = ['#FFFFFF', '#111111', '#FFD400', '#FF5A36', '#FF4F9A', '#7CFF6B', '#39C6FF', '#B79CFF']
const SPOTS: [Spot, string][] = [['high', 'Top'], ['mid', 'Middle'], ['low', 'Bottom']]
/** The arrow of undo; back: of redo */
const Turn = ({ back }: { back?: true }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={back && { transform: 'scaleX(-1)' }}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
const kept = (of: string) => `reel-panel:${of}`

export function ReelStudio({ chatId, editId, onClose, onApplied }: { chatId: string; editId: string; onClose: () => void; onApplied: () => void }) {
  const [open, setOpen] = useState<Open | null>(null), [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    fetch(`/api/pro-edit/${chatId}/panel?edit=${editId}`).then(async r => { const d = await r.json().catch(() => null); if (gone) return; if (r.ok && d) setOpen(d); else setError(d?.error ?? 'This reel could not be opened.') }, () => { if (!gone) setError('This reel could not be opened.') })
    document.body.style.overflow = 'hidden'
    return () => { gone = true; document.body.style.overflow = '' }
  }, [chatId, editId])
  return (
    <div className="es rk" role="dialog" aria-modal="true" aria-label="Edit video">
      {open ? <Studio chatId={chatId} open={open} onClose={onClose} onApplied={onApplied} />
        : <><header className="es-head"><button type="button" className="es-x" onClick={onClose} aria-label="Close">✕</button><div className="es-title">Edit video</div></header>{error ? <div className="es-err" role="alert">{error}</div> : <div className="es-loading"><span className="pe-dot" /> Opening your reel…</div>}</>}
    </div>
  )
}

export function Studio({ chatId, open, onClose, onApplied }: { chatId: string; open: Open; onClose: () => void; onApplied: () => void }) {
  const { panel, clips, pictures } = open, made = useMemo(() => firstDraft(panel), [panel])
  const [past, setPast] = useState<{ all: Draft[]; at: number }>({ all: [made], at: 0 })
  /** A change being made with the finger down: shown, not in the history yet */
  const [live, setLive] = useState<Draft | null>(null)
  const draft = live ?? past.all[past.at], cuts = useMemo(() => laid(panel, draft), [panel, draft]), total = totalOf(draft)
  const [tab, setTab] = useState<Tab>('shots'), [on, setOn] = useState(0), [picking, setPicking] = useState(false)
  const [way, setWay] = useState({ beat: !!panel.song?.on, fill: true })
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const [frame, setFrame] = useState(0), [playing, setPlaying] = useState(false)
  const player = useRef<Player>(null)
  // (their own song goes up while they go on; it is theirs to take back until the change is sent)
  const { song: sent, upload } = useSong(open.edit_id), [file, setFile] = useState<string | null>(null)
  const use = draft.song.use, songUrl = !use ? open.song_url : use.own ? file : open.songs?.[use.name] ?? null
  // (what was sent last and made no reel: it can be had back)
  const [again, setAgain] = useState<Draft | null>(null)
  useEffect(() => { try { const s = open.edit_id !== open.of && sessionStorage.getItem(kept(open.of)); if (s) setAgain(JSON.parse(s)) } catch {} }, [open])

  const at = Math.min(on, draft.cuts.length - 1), here = cuts[at], changes = changesOf(panel, draft), wrong = changes.length ? wrongIn(panel, draft) : null
  const gone = cuts.filter(c => clips[c.clip] === null).map(c => c.i + 1)
  const commit = (next: Draft, note?: string) => { setLive(null); setSaid(note ? { text: note } : null); setError(null); if (!sameDraft(next, past.all[past.at])) setPast(p => ({ all: [...p.all.slice(0, p.at + 1), next].slice(-100), at: Math.min(p.at + 1, 99) })) }
  /** A change done, or why it was not. True: done */
  const act = (d: Done, then?: () => void) => { if ('why' in d) { setLive(null); setSaid({ text: d.why, bad: true }); return false } commit(d.draft, d.note); then?.(); return true }
  // (gone up: from now on it is the song of this change. Taken off: the reel has its own again)
  const taken = useRef(draft); taken.current = draft
  useEffect(() => { const u = taken.current.song.use; if (sent?.phase === 'ready' && sent.key && !(u?.own && u.key === sent.key)) commit(sendSong(taken.current, { key: sent.key, name: sent.name.replace(/\.[a-z0-9]{2,5}$/i, '') })); else if (!sent && u?.own) commit(sendSong(taken.current, null)) }, [sent]) // eslint-disable-line react-hooks/exhaustive-deps
  const seek = (f: number) => { player.current?.seek(Math.max(0, f)) }
  const pick = (i: number, go = true) => { setOn(i); setTab('shots'); setPicking(false); if (go) { player.current?.pause(); seek(startOf(draft, i)) } }
  const step = (by: -1 | 1) => { setLive(null); setSaid(null); setPast(p => ({ ...p, at: Math.max(0, Math.min(p.all.length - 1, p.at + by)) })) }
  const close = () => { if (!busy && (!changes.length || window.confirm('Leave without saving your changes?'))) onClose() }
  const latest = useRef({ close, step, at, total }); latest.current = { close, step, at, total }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== 'range' && (e.target as HTMLInputElement).type !== 'checkbox'
      if (e.key === 'Escape') latest.current.close()
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); latest.current.step(e.shiftKey ? 1 : -1) }
      else if (e.key === ' ' && !typing && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); document.querySelector<HTMLButtonElement>('.rk-play')?.click() }
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [])

  async function save() {
    if (!changes.length || wrong || busy) return
    setBusy(true); setError(null); player.current?.pause(); upload.sending(true)
    try {
      const r = await fetch(`/api/pro-edit/${chatId}/panel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ edit_id: open.edit_id, draft }) }), d = await r.json().catch(() => ({}))
      if (!r.ok) { setError(d.error ?? 'Your changes could not be saved. Try again.'); return }
      try { sessionStorage.setItem(kept(open.of), JSON.stringify(draft)) } catch {}
      if (draft.song.use?.own) upload.sent()
      onApplied()
    } catch { setError('Your changes could not be saved. Check your connection and try again.') } finally { setBusy(false); upload.sending(false) }
  }
  const status = error ?? wrong ?? (gone.length ? gone.length > 1 ? `The clips of shots ${gone.join(', ')} were deleted. Take those shots out, or swap them.` : `The clip of shot ${gone[0]} was deleted. Take that shot out, or swap it.` : null)
  const titles = titlesIn(panel, draft)

  return (
    <>
      <header className="es-head">
        <button type="button" className="es-x" onClick={close} disabled={busy} aria-label="Close">✕</button>
        <div className="es-title">Edit video<span>{changes.length ? `Changed: ${changes.join(', ')}` : 'Change the shots, the words and the song. The reel you have now stays.'}</span></div>
        <div className="rk-undo"><button type="button" className="es-x" onClick={() => step(-1)} disabled={!past.at} aria-label="Undo" title="Undo"><Turn /></button><button type="button" className="es-x" onClick={() => step(1)} disabled={past.at >= past.all.length - 1} aria-label="Redo" title="Redo"><Turn back /></button></div>
        <button type="button" className="es-apply" disabled={!changes.length || !!wrong || !!gone.length || busy} onClick={save}>{busy ? 'Saving…' : changes.length ? 'Save new version' : 'No changes yet'}</button>
      </header>
      {status && <div className="es-err" role="alert">{status}</div>}
      {again && <div className="rk-again">Your last changes could not be made.<button type="button" className="pe-btn" onClick={() => { commit(again); setAgain(null) }}>Put them back here</button><button type="button" className="rk-link" onClick={() => setAgain(null)}>No, thanks</button></div>}
      <div className="rk-body">
        <section className="rk-stage">
          <ReelPreview ref={player} panel={panel} draft={draft} clips={clips} song={songUrl} onFrame={setFrame} onPlaying={setPlaying} />
          <div className="rk-bar">
            <button type="button" className="rk-play" onClick={() => playing ? player.current?.pause() : player.current?.play()} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
            <span>{clock(frame)} / {clock(total + (draft.end?.on ? panel.end?.frames ?? 0 : 0))}</span>
          </div>
          <p className="rk-note">Colours and effects here are close to the saved video, not exact.</p>
        </section>

        <Timeline panel={panel} draft={draft} base={past.all[past.at]} cuts={cuts} pictures={pictures} clips={clips} on={at} frame={frame} way={way} onPick={pick} onSeek={f => { player.current?.pause(); seek(f) }} onLive={setLive} onDone={act} onMoved={i => setOn(i)} onWords={() => { setTab('words') }} />

        <section className="es-panel rk-panel">
          <nav className="es-tabs">{([['shots', `Shots`, draft.cuts.length], ['words', 'Words', titles.filter(t => t.on && !t.gone).length + (draft.end?.on ? 1 : 0)], ...(panel.looks ? [['colour', 'Colour', null] as const] : []), ['song', 'Song', null]] as const).map(([id, label, n]) => <button key={id} type="button" className={`es-tab${tab === id ? ' es-tab--on' : ''}`} onClick={() => setTab(id)}>{label}{n !== null && <small>{n}</small>}</button>)}</nav>
          <div className="es-list">
            <p className={`rk-said${said?.bad ? ' rk-said--bad' : ''}`} role="status">{said?.text ?? ''}</p>
            {tab === 'shots' && here && (picking
              ? <Picker panel={panel} draft={draft} i={at} open={open} onPick={w => act(swap(panel, draft, at, w), () => { setPicking(false); seek(startOf(draft, at)) })} onClose={() => setPicking(false)} />
              : <Shot panel={panel} draft={draft} i={at} open={open} way={way} onWay={setWay} act={act} onLive={setLive} onOn={i => { setOn(i); requestAnimationFrame(() => seek(cuts[i]?.from ?? 0)) }} onSwap={() => setPicking(true)} seek={seek} />)}
            {tab === 'words' && <Words panel={panel} draft={draft} titles={titles} commit={commit} onLook={f => { player.current?.pause(); seek(f) }} />}
            {tab === 'colour' && panel.looks && here && <div className="es-card"><div className="es-card-top"><b>Colours of the whole reel</b></div><Looks list={panel.looks} on={draft.look ?? panel.look} cut={here} open={open} onPick={l => commit(setReelLook(panel, draft, l))} />
              {draft.cuts.some(c => ownLook(panel, c)) && <small className="rk-dim">Shots with colours of their own keep them. Change those under Shots.</small>}</div>}
            {tab === 'song' && <SongPart panel={panel} draft={draft} open={open} commit={commit} act={act} onLive={setLive} quiet={() => player.current?.pause()} sent={sent} upload={upload} onFile={setFile} />}
          </div>
        </section>
      </div>
    </>
  )
}

// ── The timeline ─────────────────────────────────────────────────────────────

function Timeline({ panel, draft, base, cuts, pictures, clips, on, frame, way, onPick, onSeek, onLive, onDone, onMoved, onWords }: { panel: ReelPanel; draft: Draft; /** Before the finger went down */ base: Draft; cuts: ReturnType<typeof laid>; pictures: Record<string, string | null>; clips: Record<string, string | null>; on: number; frame: number; way: { beat: boolean; fill: boolean }; onPick: (i: number, go?: boolean) => void; onSeek: (f: number) => void; onLive: (d: Draft | null) => void; onDone: (d: Done) => boolean; onMoved: (i: number) => void; onWords: () => void }) {
  const box = useRef<HTMLDivElement>(null), held = useRef<{ kind: 'start' | 'end' | 'body' | 'line'; i: number; x: number; far: boolean; last: Done | null } | null>(null)
  const [wide, setWide] = useState(0), [drop, setDrop] = useState<number | null>(null)
  useEffect(() => { const w = new ResizeObserver(() => setWide(box.current?.clientWidth ?? 0)); if (box.current) w.observe(box.current); return () => w.disconnect() }, [])
  // (all of it fits where there is room; on a phone it scrolls)
  const total = totalOf(draft), least = Math.min(...cuts.map(c => c.frames)), px = Math.max(1.4, Math.min(5, (wide - 28) / Math.max(1, totalOf(base))), Math.min(3, 30 / Math.max(1, least)))
  const edge = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(); return (e.clientX - r.left + box.current!.scrollLeft - 14) / px }
  useEffect(() => { const b = box.current; if (!b || held.current) return; const x = frame * px + 14; if (x < b.scrollLeft + 20 || x > b.scrollLeft + b.clientWidth - 40) b.scrollTo({ left: x - b.clientWidth / 3, behavior: 'smooth' }) }, [frame, px])
  function down(e: PointerEvent, kind: 'start' | 'end' | 'body' | 'line', i: number) {
    if (e.button || kind === 'body' && e.pointerType !== 'mouse') return
    e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); held.current = { kind, i, x: e.clientX, far: false, last: null }
    if (kind === 'line') onSeek(edge(e))
  }
  function moved(e: PointerEvent) {
    const h = held.current; if (!h) return
    if (Math.abs(e.clientX - h.x) > 5) h.far = true
    if (h.kind === 'line') { onSeek(edge(e)); return }
    if (!h.far) return
    if (h.kind === 'body') { const f = edge(e); setDrop(Math.max(0, Math.min(cuts.length - 1, cutAt(base, f)))); return }
    const now = startOf(base, h.i) + (h.kind === 'end' ? base.cuts[h.i].frames : 0), d = trim(panel, base, h.i, h.kind, now + (e.clientX - h.x) / px, way); h.last = d
    if (!('why' in d)) onLive(d.draft)
  }
  function up() {
    const h = held.current; held.current = null; if (!h) return
    if (h.kind === 'body') { const to = drop; setDrop(null); if (!h.far) onPick(h.i); else if (to !== null && to !== h.i && onDone(move(panel, base, h.i, to, way))) onMoved(to) } else if (h.last) onDone(h.last)
  }
  const stop = () => { held.current = null; setDrop(null); onLive(null) }
  const grab = { onPointerMove: moved, onPointerUp: up, onPointerCancel: stop }
  return (
    <section className="rk-time" aria-label="The shots, over the beats of the song">
      <div className="rk-scroll" ref={box}>
        <div className="rk-track" style={{ width: total * px + 28 }}>
          <div className="rk-ruler" onPointerDown={e => down(e, 'line', 0)} {...grab}>{beatsIn(panel, draft).filter(b => b <= total).map((b, k) => <i key={k} style={{ left: 14 + b * px }} />)}</div>
          <ol className="rk-cuts">
            {cuts.map(c => (
              <li key={`${c.n}`} className={`rk-cut${c.i === on ? ' rk-cut--on' : ''}${drop === c.i && held.current?.i !== c.i ? held.current && held.current.i < c.i ? ' rk-cut--after' : ' rk-cut--before' : ''}${held.current?.kind === 'body' && held.current.far && held.current.i === c.i ? ' rk-cut--held' : ''}`} style={{ left: 14 + c.from * px, width: c.frames * px }}>
                <button type="button" aria-pressed={c.i === on} aria-label={`Shot ${c.i + 1} of ${cuts.length}: ${c.what}, ${secs(c.frames)}${c.drop ? ', on the big moment of the song' : ''}`} onPointerDown={e => down(e, 'body', c.i)} {...grab} onClick={e => { if (!e.detail || (e.nativeEvent as unknown as { pointerType?: string }).pointerType !== 'mouse') onPick(c.i) }}>
                  <Thumb url={clips[c.clip]} picture={(c.swapped || !draft.cuts[c.i].slide_ms) && c.frames * px < 60 ? pictures[c.window] : null} ms={c.parts[0].start_ms + 200} x={(c.x[0] * c.box[2]) + c.box[0]} wide={c.frames * px >= 60} />
                  <span className="rk-n">{c.i + 1}</span>{c.frames * px > 44 && <span className="rk-s">{secs(c.frames)}</span>}{c.drop && <span className="rk-hit" title="On the big moment of the song">★</span>}
                </button>
                {c.i === on && <><b className="rk-edge rk-edge--start" title="Drag to change where it starts" onPointerDown={e => down(e, 'start', c.i)} {...grab} /><b className="rk-edge rk-edge--end" title="Drag to change where it ends" onPointerDown={e => down(e, 'end', c.i)} {...grab} /></>}
              </li>
            ))}
          </ol>
          <div className="rk-words">{titlesIn(panel, draft).filter(t => t.on && !t.gone).map((t, k) => <button key={k} type="button" style={{ left: 14 + t.from * px, width: Math.max(24, t.frames * px) }} onClick={() => { onWords(); onSeek(t.from + t.frames / 2) }}>{t.text}</button>)}</div>
          <span className="rk-line" style={{ left: 14 + Math.min(frame, total) * px }} />
        </div>
      </div>
    </section>
  )
}

// ── What can be done with one shot ───────────────────────────────────────────

function Shot({ panel, draft, i, open, way, onWay, act, onLive, onOn, onSwap, seek }: { panel: ReelPanel; draft: Draft; i: number; open: Open; way: { beat: boolean; fill: boolean }; onWay: (w: { beat: boolean; fill: boolean }) => void; act: (d: Done, then?: () => void) => boolean; onLive: (d: Draft | null) => void; onOn: (i: number) => void; onSwap: () => void; seek: (f: number) => void }) {
  const c = laid(panel, draft)[i], room = roomOf(panel, draft, i), span = spanOf(c.parts), free = room.end_ms - room.start_ms - (span.end_ms - span.start_ms), lock = panel.cuts[c.n].lock && !c.swapped ? panel.cuts[c.n].lock : null, moved = useRef<Draft | null>(null), [part, setPart] = useState<'cut' | 'fx' | 'look'>('cut'), more = panel.cuts[c.n].enter !== undefined
  const edge = (label: string, e: 'start' | 'end') => (
    <div className="rk-row"><span>{label}</span><div className="rk-pair">
      <button type="button" className="pe-btn" onClick={() => act(nudge(panel, draft, i, e, -1, way))} aria-label={`${label}: earlier`}>← Earlier</button><button type="button" className="pe-btn" onClick={() => act(nudge(panel, draft, i, e, 1, way))} aria-label={`${label}: later`}>Later →</button></div></div>)
  const done = () => { const d = moved.current; moved.current = null; if (d) act({ draft: d }) }
  return (
    <>
      <div className="es-card rk-shot">
        <div className="rk-shot-top"><div className="rk-pic"><Thumb url={open.clips[c.clip]} picture={c.swapped || !draft.cuts[i].slide_ms ? open.pictures[c.window] : null} ms={c.parts[0].start_ms + 200} x={(c.x[0] * c.box[2]) + c.box[0]} /></div>
          <div className="es-idea"><b>Shot {i + 1} of {draft.cuts.length}</b><span>{nice(c.what)}</span><small>{secs(c.frames)}{c.drop ? ' · on the big moment of the song' : ''}</small></div></div>
        <div className="sc-tools">
          <button type="button" className="pe-btn" disabled={!i} onClick={() => act(move(panel, draft, i, i - 1, way), () => onOn(i - 1))}>← Move left</button><button type="button" className="pe-btn" disabled={i === draft.cuts.length - 1} onClick={() => act(move(panel, draft, i, i + 1, way), () => onOn(i + 1))}>Move right →</button>
          <button type="button" className="pe-btn" onClick={onSwap}>Swap</button><button type="button" className="pe-btn rk-out" disabled={draft.cuts.length <= fewest(panel)} onClick={() => act(takeOut(panel, draft, i, way), () => onOn(Math.max(0, i - 1)))}>Take out</button>
        </div>
      </div>
      {more && <div className={`rk-seg${panel.looks ? '' : ' rk-seg--two'}`} role="group" aria-label="What to change on this shot">{([['cut', 'Length'], ['fx', 'Effects'], ...(panel.looks ? [['look', 'Colour'] as const] : [])] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={part === id} onClick={() => setPart(id)}>{label}</button>)}</div>}
      {part === 'fx' && more && <Effects panel={panel} draft={draft} i={i} act={act} show={() => seek(Math.max(0, c.from - 1))} />}
      {part === 'look' && panel.looks && <div className="es-card"><div className="es-card-top"><b>Colours of this shot</b></div><Looks list={['reel', ...panel.looks.filter(l => l !== 'auto' && l !== 'ref')]} on={ownLook(panel, draft.cuts[i]) ?? 'reel'} cut={c} reel={draft.look ?? panel.look} open={open} onPick={l => act({ draft: setLook(panel, draft, i, l) }, () => seek(c.from + (c.frames >> 1)))} /></div>}
      {part === 'cut' && <><div className="es-card">
        {edge('Starts', 'start')}{edge('Ends', 'end')}
        <label className="es-switch rk-switch"><input type="checkbox" checked={way.beat && draft.song.on} disabled={!draft.song.on} onChange={e => onWay({ ...way, beat: e.target.checked })} /><span />Stay on the beat</label>
        <fieldset className="rk-way"><legend>When a shot gets longer, shorter or goes out</legend>
          {([[true, 'The shot beside it fills the time'], [false, 'The reel gets shorter or longer']] as const).map(([fill, label]) => <label key={label}><input type="radio" name="rk-fill" checked={way.fill === fill} onChange={() => onWay({ ...way, fill })} />{label}</label>)}</fieldset>
      </div>
      <div className="es-card">
        <label className="es-field"><span>Which part of the clip</span>
          {free > 60 ? <span className="es-range rk-part"><input type="range" min={room.start_ms} max={room.start_ms + free} step={20} value={Math.min(span.start_ms, room.start_ms + free)} aria-valuetext={`from ${clock(span.start_ms * 30 / 1000)}`}
            onChange={e => { const d = slideTo(panel, draft, i, Number(e.target.value)); if (!('why' in d)) { moved.current = d.draft; onLive(d.draft); seek(c.from) } }} onPointerUp={done} onKeyUp={done} onBlur={done} /><small>from {clock(span.start_ms * 30 / 1000)}</small></span>
            : <small className="rk-dim">{lock ?? 'All of this shot is used already.'}</small>}</label>
        {lock && free > 60 && <small className="rk-dim">{lock}</small>}
      </div></>}
    </>
  )
}

/** Looks to choose from, each on the shot that is chosen */
function Looks({ list, on, cut, reel, open, onPick }: { list: string[]; on: string | undefined; cut: Laid; /** What “As the reel” is */ reel?: string; open: Open; onPick: (look: string) => void }) {
  return <div className="rk-looks" role="group" aria-label="Colours">{list.map(l => { const look = lookOf(l === 'reel' ? reel : l); return (
    <button key={l} type="button" aria-pressed={on === l} onClick={() => onPick(l)}><span style={{ filter: look.filter, '--tint': look.tint?.startsWith('linear') ? look.tint : `linear-gradient(${look.tint ?? 'transparent'}, ${look.tint ?? 'transparent'})` } as CSSProperties}><Thumb url={open.clips[cut.clip]} picture={open.pictures[cut.window]} ms={cut.parts[0].start_ms + 200} x={(cut.x[0] * cut.box[2]) + cut.box[0]} /></span><b>{l === 'reel' ? 'As the reel' : look.name}</b></button>) })}</div>
}

function Effects({ panel, draft, i, act, show }: { panel: ReelPanel; draft: Draft; i: number; act: (d: Done, then?: () => void) => boolean; /** The moment it comes in */ show: () => void }) {
  const c = draft.cuts[i], way = wayOf(panel, draft, i), has = fxOf(panel, c), ways = WAYS.filter(([w]) => i || FIRST_WAYS.includes(w)), at = { frames: c.frames, enter: way, heard: heardIn(panel, c) }
  const speed = speedOf(panel, c), slowest = Object.values(panel.clips).some(x => x.fps) ? SPEEDS.map(x => speedWhy(panel, c, x)).find(Boolean) : null
  const list = [...has.filter(x => !EFFECTS.includes(x)), ...EFFECTS], none = list.filter(x => !has.includes(x) && fxWhy(x, at))
  return (
    <>
      <div className="es-card"><div className="es-card-top"><b>{i ? 'How it comes in' : 'How the reel begins'}</b></div>
        <div className="rk-chips" role="group" aria-label="How it comes in">{!ways.some(([w]) => w === way) && <button type="button" aria-pressed>{wayName(way)}</button>}{ways.map(([w, name]) => <button key={w} type="button" aria-pressed={way === w} onClick={() => act(setWay(panel, draft, i, w), show)}>{name}</button>)}</div></div>
      {Object.values(panel.clips).some(x => x.fps) && <div className="es-card"><div className="es-card-top"><b>Speed</b><small>{speed === null ? 'It changes in the shot' : speed === 1 ? 'As it was filmed' : speed < 1 ? 'Slow motion' : 'Faster'}</small></div>
        <div className="rk-chips" role="group" aria-label="Speed">{SPEEDS.map(x => <button key={x} type="button" aria-pressed={speed === x} disabled={!!speedWhy(panel, c, x)} onClick={() => act(setSpeed(panel, draft, i, x), show)}>{x}×</button>)}{c.speed && <button type="button" onClick={() => act(setSpeed(panel, draft, i, null), show)}>As it was</button>}</div>
        {slowest && <small className="rk-dim">{slowest}</small>}</div>}
      <div className="es-card"><div className="es-card-top"><b>Effects on it</b></div>
        <div className="rk-chips" role="group" aria-label="Effects on it">{list.map(x => <button key={x} type="button" aria-pressed={has.includes(x)} disabled={none.includes(x)} title={none.includes(x) ? fxWhy(x, at)! : undefined} onClick={() => act(setFx(panel, draft, i, withFx(has, x)), show)}>{fxName(x)}</button>)}</div>
        {!!none.length && <small className="rk-dim">{at.heard ? 'The sound of this shot is heard, so its picture is not stopped.' : 'Some effects need a longer shot.'}</small>}</div>
    </>
  )
}

function Picker({ panel, draft, i, open, onPick, onClose }: { panel: ReelPanel; draft: Draft; i: number; open: Open; onPick: (w: string) => void; onClose: () => void }) {
  const own = panel.cuts[draft.cuts[i].n], frames = draft.cuts[i].frames, free = freeFor(panel, draft, i).filter(m => open.clips[m.clip]), back = draft.cuts[i].window !== own.window
  const fits = (w: string) => { const d = { ...draft, cuts: draft.cuts.map((c, k) => k === i ? { ...c, window: w, skip: 0, slide_ms: 0 } : c) }; return mostOf(panel, d, i) >= frames * SLOWEST }
  const all = free.map(m => ({ m, short: !fits(m.window) })).sort((a, b) => Number(!!a.m.lock || a.short) - Number(!!b.m.lock || b.short))
  return (
    <div className="sc-picker rk-picker">
      <div className="sc-picker-top"><b>Put another moment in place {i + 1}</b><button type="button" className="es-x" onClick={onClose} aria-label="Close">✕</button></div>
      {back && <button type="button" className="pe-btn" onClick={() => onPick(own.window)}>Put the first one back</button>}
      {!all.length && <p className="es-empty">No other moment of your clips is free for this place.</p>}
      <div className="sc-options">{all.map(({ m, short }) => <button key={m.window} type="button" className="sc-option" disabled={short || !!m.lock} title={m.lock} onClick={() => onPick(m.window)}><Thumb url={open.clips[m.clip]} picture={open.pictures[m.window]} ms={m.start_ms + 300} x={m.x[0] * m.box[2] + m.box[0]} /><span>{nice(m.what)}<small>{m.lock ? 'Ask for it in the chat' : short ? 'Too short here' : ''}</small></span></button>)}</div>
      {all.some(x => x.m.lock) && <p className="es-hint">“Ask for it in the chat”: something private may be read there. I check it and blur it first.</p>}
    </div>
  )
}

// ── Words and song ───────────────────────────────────────────────────────────

function Words({ panel, draft, titles, commit, onLook }: { panel: ReelPanel; draft: Draft; titles: ReturnType<typeof titlesIn>; commit: (d: Draft) => void; onLook: (f: number) => void }) {
  useEffect(() => { for (const f of panel.fonts) if (/^[\w-]+$/.test(f)) new FontFace(`rk ${f}`, `url(/caption-fonts/${f}.ttf)`).load().then(x => document.fonts.add(x), () => {}) }, [panel])
  const set = (k: number, t: Partial<DraftTitle>) => { commit({ ...draft, titles: draft.titles.map((x, j) => j === k ? { ...x, ...t } : x) }) }
  const look = (k: number) => { const t = titles[k]; if (t && !t.gone) onLook(t.from + t.frames * 0.75) }
  return (
    <>
      {titles.map((t, k) => t.gone ? <div key={k} className="es-card es-card--off"><div className="es-card-top"><b>{t.text}</b><small>Its shot is out, so it is not shown</small></div></div> : (
        <div key={k} className={`es-card${t.on ? '' : ' es-card--off'}`}>
          <div className="es-card-top"><b>{t.kind === 'opening' ? 'Opening words' : 'Name on a shot'}</b><label className="es-switch"><input type="checkbox" checked={t.on} onChange={e => { set(k, { on: e.target.checked }); look(k) }} /><span />{t.on ? 'Shown' : 'Off'}</label></div>
          {t.on && <>
            <label className="es-field"><span>Text</span><input className="es-input" value={t.text} maxLength={60} onFocus={() => look(k)} onChange={e => set(k, { text: e.target.value })} /></label>
            {t.kind === 'opening' && <label className="es-field"><span>Small line above</span><input className="es-input" value={t.kicker} maxLength={60} placeholder="Nothing" onFocus={() => look(k)} onChange={e => set(k, { kicker: e.target.value })} /></label>}
            <div className="es-field"><span>Font</span><div className="rk-fonts" role="group" aria-label="Font">{panel.fonts.map(f => <button key={f} type="button" aria-pressed={t.font === f} style={{ fontFamily: `'rk ${f}'` }} onClick={() => { set(k, { font: f }); look(k) }}>{FONT(f)}</button>)}</div></div>
            <div className="es-field"><span>Colour</span><div className="rk-colors" role="group" aria-label="Colour">{COLORS.map(c => <button key={c} type="button" aria-label={c} aria-pressed={t.color === c} style={{ background: c }} onClick={() => { set(k, { color: c }); look(k) }} />)}<label className="rk-any" title="Any colour"><input type="color" value={t.color ?? '#ffffff'} onChange={e => set(k, { color: e.target.value.toUpperCase() })} />+</label></div></div>
            <div className="es-field"><span>Place</span><div className="rk-seg" role="group" aria-label="Place">{SPOTS.map(([s, label]) => <button key={s} type="button" aria-pressed={t.spot === s} onClick={() => { set(k, { spot: s }); look(k) }}>{label}</button>)}</div></div>
          </>}
        </div>))}
      {!draft.titles.some(t => t.n === null || panel.titles[t.n].kind === 'opening') && (panel.titles[0] || panel.end) && <button type="button" className="pe-btn rk-add" onClick={() => { commit({ ...draft, titles: [...draft.titles, { n: null, on: true, text: 'Your words', kicker: '', font: null, color: null, spot: 'low' }] }); onLook(30) }}>+ Add opening words</button>}
      {draft.end && panel.end && <div className={`es-card${draft.end.on ? '' : ' es-card--off'}`}><div className="es-card-top"><b>Last card</b><label className="es-switch"><input type="checkbox" checked={draft.end.on} onChange={e => commit({ ...draft, end: { ...draft.end!, on: e.target.checked } })} /><span />{draft.end.on ? 'Shown' : 'Off'}</label></div>
        {draft.end.on && <input className="es-input" aria-label="Text of the last card" value={draft.end.text} maxLength={60} onFocus={() => onLook(totalOf(draft) + panel.end!.frames * 0.8)} onChange={e => commit({ ...draft, end: { ...draft.end!, text: e.target.value } })} />}</div>}
      {!titles.length && !draft.end && !panel.titles.length && <p className="es-empty">There are no words in this reel. Ask for them in the chat, then change them here.</p>}
    </>
  )
}

const MOODS: Record<string, string> = { upbeat: 'happy', driving: 'full of energy', lofi: 'soft beat', minimal: 'quiet', dark: 'dark', cinematic: 'big', emotional: 'moving' }
function SongPart({ panel, draft, open, commit, act, onLive, quiet, sent, upload, onFile }: { panel: ReelPanel; draft: Draft; open: Open; commit: (d: Draft) => void; act: (d: Done) => boolean; onLive: (d: Draft | null) => void; /** The reel stops while a song is tried */ quiet: () => void; sent: SongState; upload: SongUpload; onFile: (url: string | null) => void }) {
  const [heard, setHeard] = useState<string | null>(null), box = useRef<HTMLAudioElement>(null), picked = draft.song.use, now_ = songOf(panel, draft)
  const listen = (name: string) => { const a = box.current; if (!a) return; if (heard === name) { a.pause(); setHeard(null); return } quiet(); a.src = (name === panel.song?.name ? open.song_url : open.songs?.[name]) ?? ''; const s = panel.songs?.find(s => s.name === name); a.currentTime = Math.max(0, (s ? s.drop_ms ?? 0 : panel.from_ms) / 1000 - (s ? 4 : 0)); a.play().then(() => setHeard(name), () => setHeard(null)) }
  const names = panel.song && panel.songs ? [{ name: panel.song.name, moods: [] as string[], now: true }, ...panel.songs.map(s => ({ name: s.name, moods: s.moods, now: false, own: s.own }))] : []
  const s = panel.song, now = useRef<Draft | null>(null), done = () => { const d = now.current; now.current = null; if (d) commit(d) }
  if (!s) return <p className="es-empty">The song of this reel could not be opened here.</p>
  return (<>
    <div className="es-card">
      <div className="es-card-top"><b>{nice(now_?.name ?? s.name)}</b><label className="es-switch"><input type="checkbox" checked={draft.song.on} onChange={e => commit({ ...draft, song: { ...draft.song, on: e.target.checked } })} /><span />{draft.song.on ? 'On' : 'Off'}</label></div>
      {draft.song.on && <label className="es-field"><span>Volume</span><span className="es-range"><small>Quieter</small><input type="range" min={-10} max={10} step={1} value={draft.song.db} disabled={!s.beside} aria-valuetext={`${draft.song.db} decibels`} onChange={e => { now.current = { ...draft, song: { ...draft.song, db: Number(e.target.value) } }; onLive(now.current) }} onPointerUp={done} onKeyUp={done} onBlur={done} /><small>Louder</small></span></label>}
      <small className="rk-dim">{!s.beside ? 'Only the song is heard in this reel, so there is nothing to make it louder or quieter against.' : 'Louder or quieter than the sounds of your clips. The whole reel is set to the usual loudness when it is saved.'}</small>
      {!panel.songs && <small className="rk-dim">To use another song, ask for it in the chat.</small>}
      {picked?.own && <small className="rk-dim">I find its beat when you save, and move the cuts to it. Here it plays from its start.</small>}
    </div>
    {!!names.length && <div className="es-card"><div className="es-card-top"><b>Another song</b></div>
      <small className="rk-dim">The shots stay in their order. The cuts move to the beat of the new song.</small>
      <ul className="rk-songs">{names.map(x => { const on = picked ? !picked.own && picked.name === x.name : x.now; return (
        <li key={x.name} className={on ? 'rk-songs-on' : ''}><button type="button" className="rk-hear" disabled={!(x.now ? open.song_url : open.songs?.[x.name])} onClick={() => listen(x.name)} aria-label={`${heard === x.name ? 'Stop' : 'Listen to'} ${nice(x.name)}`}>{heard === x.name ? '❚❚' : '▶'}</button>
          <span>{nice(x.name)}<small>{x.now ? 'In the reel now' : 'own' in x && x.own ? 'Your song' : x.moods.map(m => MOODS[m] ?? m).join(', ')}</small></span>
          <button type="button" className="pe-btn" disabled={on} onClick={() => { box.current?.pause(); setHeard(null); if (act(pickSong(panel, draft, x.name)) && sent) upload.remove() }}>{on ? 'Chosen' : 'Use'}</button></li>) })}</ul>
      {open.own_song && <SongPicker song={sent} upload={{ ...upload, pick: async f => { onFile(URL.createObjectURL(f)); await upload.pick(f) }, remove: () => { onFile(null); upload.remove() } }} locked={false} note="Only add music you have the right to use." />}
      <audio ref={box} onEnded={() => setHeard(null)} />
    </div>}
  </>)
}
