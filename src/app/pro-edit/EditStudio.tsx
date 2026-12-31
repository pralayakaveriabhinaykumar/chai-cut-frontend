'use client'

// The edit screen of a finished pro edit (user, 12 Dec 2026: "user can edit the video after its completion"): every
// caption line, each graphic's words, the B-roll shots, the music and the end card, changed by hand. Apply sends only
// what changed; the worker puts it in exactly as typed (no AI in between) and renders the edit again as the chat's
// next version.
import { useEffect, useMemo, useRef, useState } from 'react'

type Elements = {
  caption_language: 'roman' | 'native'
  captions: { from: number; to: number; start_ms: number; end_ms: number; text: string }[]
  graphics: { n: number; template: string; start_ms: number; end_ms: number; placed: boolean; off: boolean; fields: { path: string; label: string; value: string }[] }[]
  broll: { n: number; start_ms: number; end_ms: number; idea: string; kind: string; off: boolean }[]
  music: { on: boolean; mood: string | null; volume_db: number | null }
  end_card: { text: string; subtitle: string; cta: string } | null
}
type Tab = 'captions' | 'graphics' | 'broll' | 'music' | 'end'

const clock = (ms: number) => { const s = Math.max(0, ms / 1000); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` }
const nice = (t: string) => (t || 'graphic').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase())
const DEFAULT_DB = -22

export function EditStudio({ chatId, editId, onClose, onApplied }: { chatId: string; editId: string; onClose: () => void; onApplied: () => void }) {
  const [orig, setOrig] = useState<Elements | null>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('captions')
  const [t, setT] = useState(0)
  const [busy, setBusy] = useState(false)
  // the edits (only what differs from the edit as it is)
  const [caps, setCaps] = useState<Record<number, string>>({})
  const [gfx, setGfx] = useState<Record<number, { off?: boolean; fields: Record<string, string> }>>({})
  const [broll, setBroll] = useState<Record<number, boolean>>({})
  // the creator's own clips in shots' places (uploaded straight to storage: "Use my clip")
  const [own, setOwn] = useState<Record<number, { key?: string; name: string; pct: number; error?: string }>>({})
  function addMyClip(n: number, file: File) {
    setOwn(o => ({ ...o, [n]: { name: file.name, pct: 0 } }))
    void (async () => {
      try {
        const r = await fetch('/api/pro-edit/clip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, type: file.type || 'video/mp4', size: file.size }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok || !j.url) throw new Error(j.error || 'Could not start the upload.')
        await new Promise<void>((res, rej) => {
          const x = new XMLHttpRequest()
          x.open('PUT', j.url)
          x.setRequestHeader('Content-Type', file.type || 'video/mp4')
          x.upload.onprogress = e => { if (e.lengthComputable) setOwn(o => ({ ...o, [n]: { ...o[n], name: file.name, pct: Math.round((e.loaded / e.total) * 100) } })) }
          x.onload = () => (x.status < 300 ? res() : rej(new Error('The upload failed.')))
          x.onerror = () => rej(new Error('The upload failed.'))
          x.send(file)
        })
        setOwn(o => ({ ...o, [n]: { name: file.name, pct: 100, key: j.key } }))
        setBroll(b => ({ ...b, [n]: false }))
      } catch (e) {
        setOwn(o => ({ ...o, [n]: { name: file.name, pct: 0, error: e instanceof Error ? e.message : 'The upload failed.' } }))
      }
    })()
  }
  const [musicOn, setMusicOn] = useState<boolean | null>(null)
  const [musicDb, setMusicDb] = useState<number | null>(null)
  const [end, setEnd] = useState<{ off?: boolean; text?: string; subtitle?: string; cta?: string }>({})
  const [wide, setWide] = useState(false)
  const vid = useRef<HTMLVideoElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    fetch(`/api/pro-edit/${chatId}/edit?edit=${editId}`).then(async r => {
      const d = await r.json().catch(() => ({}))
      if (!live) return
      if (!r.ok) { setErr(d.error ?? 'Could not open this edit.'); return }
      setOrig(d.elements); setVideoUrl(d.video_url); setWide(!!d.wide)
    }).catch(() => live && setErr('Could not open this edit.'))
    return () => { live = false }
  }, [chatId, editId])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', k)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = '' }
  }, [busy, onClose])

  const seek = (ms: number) => { const v = vid.current; if (v) { v.currentTime = ms / 1000 + 0.05; v.play().catch(() => {}) } }
  const tms = t * 1000
  const nowCap = orig?.captions.findIndex(c => tms >= c.start_ms && tms <= c.end_ms + 150) ?? -1
  // (the line being spoken stays in view while the video plays)
  useEffect(() => {
    if (tab !== 'captions' || nowCap < 0 || vid.current?.paused) return
    listRef.current?.querySelector(`[data-cap="${nowCap}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [nowCap, tab])

  const graphics = useMemo(() => (orig?.graphics ?? []).filter(g => g.placed || g.off), [orig])
  const manual = useMemo(() => {
    if (!orig) return null
    const m: Record<string, unknown> = {}
    const c = orig.captions.flatMap((cap, i) => caps[i] !== undefined && caps[i].trim() !== cap.text.trim() ? [{ from: cap.from, to: cap.to, text: caps[i] }] : [])
    if (c.length) m.captions = c
    const g = graphics.flatMap(gr => {
      const e = gfx[gr.n]
      if (!e) return []
      const fields = Object.fromEntries(Object.entries(e.fields).filter(([p, v]) => v.trim() !== (gr.fields.find(f => f.path === p)?.value ?? '').trim()))
      const off = e.off !== undefined && e.off !== gr.off ? e.off : undefined
      return off !== undefined || Object.keys(fields).length ? [{ n: gr.n, ...(off !== undefined ? { off } : {}), ...(Object.keys(fields).length ? { fields } : {}) }] : []
    })
    if (g.length) m.graphics = g
    const b = orig.broll.flatMap(s => own[s.n]?.key ? [{ n: s.n, off: false, own_key: own[s.n].key }]
      : broll[s.n] !== undefined && broll[s.n] !== s.off ? [{ n: s.n, off: broll[s.n] }] : [])
    if (b.length) m.broll = b
    const mu: Record<string, unknown> = {}
    if (musicOn !== null && musicOn !== orig.music.on) mu.on = musicOn
    if (musicDb !== null && musicDb !== (orig.music.volume_db ?? DEFAULT_DB)) mu.volume_db = musicDb
    if (Object.keys(mu).length) m.music = mu
    const e: Record<string, unknown> = {}
    if (end.off) e.off = true
    else for (const k of ['text', 'subtitle', 'cta'] as const) if (end[k] !== undefined && end[k]!.trim() !== (orig.end_card?.[k] ?? '').trim()) e[k] = end[k]
    if (Object.keys(e).length) m.end_card = e
    return m
  }, [orig, graphics, caps, gfx, broll, own, musicOn, musicDb, end])
  const counts = {
    captions: (manual?.captions as unknown[] | undefined)?.length ?? 0, graphics: (manual?.graphics as unknown[] | undefined)?.length ?? 0,
    broll: (manual?.broll as unknown[] | undefined)?.length ?? 0, music: manual?.music ? 1 : 0, end: manual?.end_card ? 1 : 0,
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0)

  async function apply() {
    if (!manual || !total) return
    setBusy(true); setErr(null)
    try {
      const r = await fetch(`/api/pro-edit/${chatId}/edit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ edit_id: editId, manual }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(d.error ?? 'Could not apply. Try again.'); return }
      onApplied()
    } finally { setBusy(false) }
  }
  function close() {
    if (total && !window.confirm('Leave without applying your changes?')) return
    onClose()
  }

  const dur = vid.current?.duration && Number.isFinite(vid.current.duration) ? vid.current.duration * 1000 : (orig?.captions.at(-1)?.end_ms ?? 1) + 2500
  const pct = (ms: number) => `${Math.min(100, Math.max(0, (ms / dur) * 100))}%`
  const tabs: { id: Tab; label: string; n?: number }[] = [
    { id: 'captions', label: 'Captions', n: orig?.captions.length }, { id: 'graphics', label: 'Graphics', n: graphics.length },
    { id: 'broll', label: 'B-roll', n: orig?.broll.length }, { id: 'music', label: 'Music' }, { id: 'end', label: 'End card' },
  ]

  return (
    <div className="es" role="dialog" aria-modal="true" aria-label="Edit video">
      <header className="es-head">
        <button type="button" className="es-x" onClick={close} disabled={busy} aria-label="Close">✕</button>
        <div className="es-title">Edit video<span>Change anything, then apply — exactly what you type goes in.</span></div>
        <button type="button" className="es-apply" disabled={!total || busy} onClick={apply}>
          {busy ? 'Applying…' : total ? `Apply ${total} change${total === 1 ? '' : 's'}` : 'No changes yet'}
        </button>
      </header>
      {err && <div className="es-err">{err}</div>}
      {!orig && !err && <div className="es-loading"><span className="pe-dot" /> Opening your edit…</div>}
      {orig && (
        <div className="es-body">
          <section className="es-stage">
            {videoUrl
              ? <video ref={vid} className={wide ? 'es-video es-video--wide' : 'es-video'} src={videoUrl} controls playsInline preload="auto" onTimeUpdate={e => setT(e.currentTarget.currentTime)} />
              : <div className="es-video es-video--none">The video could not be loaded.</div>}
            {/* where everything sits in time: click to jump */}
            <div className="es-lanes" aria-hidden>
              {([['Captions', orig.captions.map((c, i) => ({ k: `c${i}`, a: c.start_ms, z: c.end_ms, on: !!caps[i] && caps[i] !== c.text, off: false, go: () => { setTab('captions'); seek(c.start_ms) } }))],
                ['Graphics', graphics.map(g => ({ k: `g${g.n}`, a: g.start_ms, z: g.end_ms, on: !!gfx[g.n], off: gfx[g.n]?.off ?? g.off, go: () => { setTab('graphics'); seek(g.start_ms) } }))],
                ['B-roll', orig.broll.map(b => ({ k: `b${b.n}`, a: b.start_ms, z: b.end_ms, on: broll[b.n] !== undefined, off: broll[b.n] ?? b.off, go: () => { setTab('broll'); seek(b.start_ms) } }))]] as const)
                .map(([name, items]) => (
                  <div key={name} className="es-lane">
                    <span className="es-lane-name">{name}</span>
                    <div className="es-lane-track">
                      {items.map(it => <button key={it.k} type="button" tabIndex={-1} className={`es-blk${it.on ? ' es-blk--on' : ''}${it.off ? ' es-blk--off' : ''}`}
                        style={{ left: pct(it.a), width: `max(3px, calc(${pct(it.z)} - ${pct(it.a)}))` }} onClick={it.go} />)}
                      <span className="es-head-line" style={{ left: pct(tms) }} />
                    </div>
                  </div>
                ))}
            </div>
          </section>

          <section className="es-panel">
            <nav className="es-tabs">
              {tabs.map(x => (
                <button key={x.id} type="button" className={`es-tab${tab === x.id ? ' es-tab--on' : ''}`} onClick={() => setTab(x.id)}>
                  {x.label}{x.n !== undefined && <small>{x.n}</small>}{counts[x.id] > 0 && <i className="es-dot" />}
                </button>
              ))}
            </nav>
            <div className="es-list" ref={listRef}>
              {tab === 'captions' && (
                <>
                  <p className="es-hint">Fix any word. Each line keeps its timing. {orig.caption_language === 'roman' ? 'Captions are in English letters.' : ''}</p>
                  {orig.captions.map((c, i) => {
                    const v = caps[i] ?? c.text, changed = v.trim() !== c.text.trim()
                    return (
                      <div key={i} data-cap={i} className={`es-cap${i === nowCap ? ' es-cap--now' : ''}${changed ? ' es-cap--changed' : ''}`}>
                        <button type="button" className="es-time" onClick={() => seek(c.start_ms)} title="Play from here">{clock(c.start_ms)}</button>
                        <input className="es-input" value={v} maxLength={200} onFocus={() => vid.current?.pause()}
                          onChange={e => setCaps(s => ({ ...s, [i]: e.target.value }))} />
                        {changed && <button type="button" className="es-undo" title="Undo" onClick={() => setCaps(s => { const n = { ...s }; delete n[i]; return n })}>↺</button>}
                      </div>
                    )
                  })}
                </>
              )}

              {tab === 'graphics' && (
                <>
                  <p className="es-hint">Change the words on any graphic, or remove it.</p>
                  {graphics.length === 0 && <p className="es-empty">No graphics in this edit.</p>}
                  {graphics.map(g => {
                    const e = gfx[g.n], off = e?.off ?? g.off
                    const set = (patch: Partial<{ off: boolean; fields: Record<string, string> }>) => setGfx(s => ({ ...s, [g.n]: { ...s[g.n], ...patch, fields: patch.fields ?? s[g.n]?.fields ?? {} } }))
                    return (
                      <div key={g.n} className={`es-card${off ? ' es-card--off' : ''}${tms >= g.start_ms && tms <= g.end_ms ? ' es-card--now' : ''}`}>
                        <div className="es-card-top">
                          <button type="button" className="es-time" onClick={() => seek(g.start_ms)}>{clock(g.start_ms)}</button>
                          <b>{nice(g.template)}</b>
                          <label className="es-switch" title={off ? 'Removed' : 'Shown'}>
                            <input type="checkbox" checked={!off} onChange={x => set({ off: !x.target.checked })} /><span />{off ? 'Removed' : 'Shown'}
                          </label>
                        </div>
                        {!off && g.fields.map(f => (
                          <label key={f.path} className="es-field">
                            <span>{f.label}</span>
                            <input className="es-input" value={e?.fields[f.path] ?? f.value} maxLength={160} onFocus={() => seek(g.start_ms)}
                              onChange={x => set({ fields: { ...(e?.fields ?? {}), [f.path]: x.target.value } })} />
                          </label>
                        ))}
                      </div>
                    )
                  })}
                </>
              )}

              {tab === 'broll' && (
                <>
                  <p className="es-hint">Remove a cutaway you don&apos;t want (you stay on screen there instead), or use your own clip in its place.</p>
                  {orig.broll.length === 0 && <p className="es-empty">No B-roll in this edit.</p>}
                  {orig.broll.map(b => {
                    const off = broll[b.n] ?? b.off
                    return (
                      <div key={b.n} className={`es-card es-card--row${off ? ' es-card--off' : ''}${tms >= b.start_ms && tms <= b.end_ms ? ' es-card--now' : ''}`}>
                        <button type="button" className="es-time" onClick={() => seek(b.start_ms)}>{clock(b.start_ms)}</button>
                        <span className="es-idea">{b.idea || 'Cutaway'}<small>{((b.end_ms - b.start_ms) / 1000).toFixed(1)} s{b.kind ? ` · ${b.kind}` : ''}</small></span>
                        <label className="es-switch"><input type="checkbox" checked={!off} onChange={x => setBroll(s => ({ ...s, [b.n]: !x.target.checked }))} /><span />{off ? 'Removed' : 'Kept'}</label>
                        <label className="es-own">
                          <input type="file" accept="video/*" hidden onChange={x => { const f = x.target.files?.[0]; x.target.value = ''; if (f) addMyClip(b.n, f) }} />
                          {own[b.n]?.key ? `✓ ${own[b.n].name.slice(0, 22)}` : own[b.n]?.error ? own[b.n].error : own[b.n] ? `Uploading ${own[b.n].pct}%` : '⇄ Use my clip'}
                        </label>
                      </div>
                    )
                  })}
                </>
              )}

              {tab === 'music' && (() => {
                const on = musicOn ?? orig.music.on, db = musicDb ?? orig.music.volume_db ?? DEFAULT_DB
                return (
                  <div className="es-card">
                    <div className="es-card-top">
                      <b>Background music{orig.music.mood ? <small> · {orig.music.mood}</small> : null}</b>
                      <label className="es-switch"><input type="checkbox" checked={on} onChange={x => setMusicOn(x.target.checked)} /><span />{on ? 'On' : 'Off'}</label>
                    </div>
                    {on && (
                      <label className="es-field">
                        <span>Level</span>
                        <div className="es-range"><small>Quiet</small>
                          <input type="range" min={-36} max={-12} step={1} value={db} onChange={x => setMusicDb(Number(x.target.value))} />
                          <small>Loud</small></div>
                      </label>
                    )}
                    {!orig.music.on && on && <p className="es-hint">Music comes back as it was made for this video.</p>}
                  </div>
                )
              })()}

              {tab === 'end' && (
                <div className={`es-card${end.off ? ' es-card--off' : ''}`}>
                  <div className="es-card-top">
                    <b>Closing card</b>
                    {orig.end_card && <label className="es-switch"><input type="checkbox" checked={!end.off} onChange={x => setEnd(s => ({ ...s, off: !x.target.checked }))} /><span />{end.off ? 'Removed' : 'Shown'}</label>}
                  </div>
                  {!orig.end_card && <p className="es-hint">This edit has no closing card. Fill these in to add one.</p>}
                  {!end.off && ([['text', 'Big line'], ['subtitle', 'Small line'], ['cta', 'Call to action (phone, @handle, website…)']] as const).map(([k, label]) => (
                    <label key={k} className="es-field">
                      <span>{label}</span>
                      <input className="es-input" value={end[k] ?? orig.end_card?.[k] ?? ''} maxLength={120} placeholder={k === 'cta' ? 'Call / WhatsApp 98765 43210' : ''}
                        onFocus={() => { const v = vid.current; if (v?.duration) { v.currentTime = Math.max(0, v.duration - 1.2); v.pause() } }}
                        onChange={x => setEnd(s => ({ ...s, [k]: x.target.value }))} />
                    </label>
                  ))}
                </div>
              )}
            </div>
            <footer className="es-foot">
              {total ? <>Your changes make a new version in the chat (about 5 minutes). This one stays as it is.</> : <>Click a time to play from there.</>}
            </footer>
          </section>
        </div>
      )}
    </div>
  )
}
