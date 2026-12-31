'use client'
/**
 * Ready templates (spec 014, the page: spec 016): the templates, this person's videos, one template, its edit screen and the finished video.
 * The address says where you are: ?videos · ?t=<template> · ?t=…&edit=new|<job> · ?job=<job>, so a reload or a link comes back to it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Play, RotateCcw } from 'lucide-react'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { FillButtonContent } from '@/components/ui/fill-button'
import type { ReadyDraft, ReadyStatus, ReadyTemplate, ReadyVideo } from '@/server/dev/readyTemplates'
import { Edit, whoIn } from './Edit'
import { API, Cover, Preview } from './Preview'
import { ask, Dialog, json } from './parts'
import { clock, many, whenText } from './plan'
import './ready-templates.css'

const HOME = '/ready-templates'
const link = (q: Record<string, string>) => `${HOME}?${new URLSearchParams(q)}`
const count = (t: ReadyTemplate, kind: string) => t.places.filter(p => p.kind === kind).length

export function ReadyTemplates({ templates, mine }: { templates: ReadyTemplate[]; mine: ReadyVideo[] }) {
  const q = useSearchParams(), t = q.get('t'), edit = q.get('edit'), job = q.get('job'), list = q.has('videos')
  const [videos, setVideos] = useState(mine), [toast, setToast] = useState<ReadyVideo | null>(null)
  const seen = useRef(new Map(mine.map(v => [v.id, v.state]))), at = useRef<string | null>(job), main = useRef<HTMLElement>(null)
  const go = useCallback((to: string, replace = false) => window.history[replace ? 'replaceState' : 'pushState'](null, '', to), [])
  const nameOf = (v: { template: string }) => templates.find(x => x.id === v.template)?.name ?? 'Template'

  const refresh = useCallback(async () => {
    const got = await ask<{ videos: ReadyVideo[] }>(`${API}?videos=1`).catch(() => null)
    if (!got) return
    const done = got.videos.find(v => v.state === 'ready' && seen.current.get(v.id) === 'running' && at.current !== v.id)
    seen.current = new Map(got.videos.map(v => [v.id, v.state]))
    setVideos(got.videos)
    if (done) setToast(done)
  }, [])
  const running = videos.some(v => v.state === 'running')
  useEffect(() => { if (!running) return; const i = setInterval(refresh, 3000); return () => clearInterval(i) }, [running, refresh])
  useEffect(() => { if (!toast) return; const i = setTimeout(() => setToast(null), 10000); return () => clearTimeout(i) }, [toast])
  // (another screen: from its top, and the list as it is now)
  const screen = `${t ?? ''}|${edit ? 'edit' : ''}|${job ?? ''}|${list}`, was = useRef(screen)
  useEffect(() => {
    at.current = job
    if (was.current === screen) return
    was.current = screen; window.scrollTo(0, 0); main.current?.focus({ preventScroll: true }); setToast(null); void refresh()
  }, [screen, job, refresh])

  const tpl = templates.find(x => x.id === t) ?? null, video = videos.find(v => v.id === job)
  const trail = job ? [{ label: 'My videos', href: link({ videos: '1' }) }, { label: video ? nameOf(video) : 'Video' }]
    : tpl && edit ? [{ label: tpl.name, href: link({ t: tpl.id }) }, { label: 'Edit' }] : tpl ? [{ label: tpl.name }] : list ? [{ label: 'My videos' }] : []

  return (
    <div className="rt">
      <nav className="rt-nav app-nav">
        <Breadcrumbs items={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Ready templates', ...(trail.length ? { href: HOME } : {}) }, ...trail]} />
        <span className="rt-local">Test page, only on this PC</span>
      </nav>
      <main ref={main} tabIndex={-1} className="rt-main">
        {job ? <OneVideo key={job} job={job} templates={templates} go={go} changed={refresh} />
          : tpl && edit ? <Open key={tpl.id} tpl={tpl} first={edit} go={go} changed={refresh} />
          : tpl ? <About tpl={tpl} go={go} />
          : (
            <div className="rt-wrap">
              <header><h1>Ready templates</h1><p className="rt-muted rt-lead">Pick a template and add your video. You get it back edited in the same style.</p></header>
              <nav className="rt-tabs" aria-label="Ready templates">
                <a href={HOME} aria-current={list ? undefined : 'page'} onClick={e => { if (plain(e)) go(HOME) }}>Templates</a>
                <a href={link({ videos: '1' })} aria-current={list ? 'page' : undefined} onClick={e => { if (plain(e)) go(link({ videos: '1' })) }}>My videos<span className="rt-count">{videos.length}</span></a>
              </nav>
              {list ? <Mine videos={videos} templates={templates} go={go} changed={refresh} /> : (
                <ul className="rt-grid">
                  {templates.map(x => (
                    <li key={x.id}>
                      <a className="rt-card" href={link({ t: x.id })} onClick={e => { if (plain(e)) go(link({ t: x.id })) }}>
                        <span className="rt-pic"><Cover id={x.id} /><span className="rt-len">{clock(Math.ceil(x.seconds))}</span></span>
                        <span className="rt-name">{x.name}</span>
                        <span className="rt-sub">{many(count(x, 'picture'), 'picture')}, {many(count(x, 'clip'), 'clip')} (optional)</span>
                      </a>
                    </li>
                  ))}
                  {!templates.length && <li className="rt-muted">No templates are here yet.</li>}
                </ul>
              )}
            </div>
          )}
      </main>
      <div className={`rt-toast${toast ? ' is-on' : ''}`} role="status">{toast && <><span>Your {nameOf(toast)} video is ready.</span><button type="button" onClick={() => go(link({ job: toast.id }))}>Watch</button></>}</div>
    </div>
  )
}

/** A plain click stays on this page; Ctrl, Shift or the middle button do what a link does */
const plain = (e: React.MouseEvent) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return false; e.preventDefault(); return true }
type Go = (to: string, replace?: boolean) => void

function About({ tpl, go }: { tpl: ReadyTemplate; go: Go }) {
  const s = Math.ceil(tpl.seconds)
  return (
    <div className="rt-wrap rt-detail">
      <Preview tpl={tpl} />
      <div>
        <h1>{tpl.name}</h1><p className="rt-muted rt-lead">{tpl.about}.</p>
        <dl className="rt-facts">
          <div><dt>You need</dt><dd><b>One video of {s} seconds or more</b><span>{whoIn(tpl.id)}.</span></dd></div>
          <div><dt>You can add</dt><dd><b>{many(count(tpl, 'picture'), 'picture')}, {many(count(tpl, 'clip'), 'clip')} and your logo</b><span>All of these are optional.</span></dd></div>
          <div><dt>You get</dt><dd><b>A {s} second vertical video</b><span>What is said in your video appears as captions in this style. The sound is the template&apos;s own, so your voice is not heard. The finished video goes to My videos.</span></dd></div>
        </dl>
        <div className="rt-stick"><button type="button" className="rt-go fill-btn" onClick={() => go(link({ t: tpl.id, edit: 'new' }))}><FillButtonContent>Use template</FillButtonContent></button></div>
      </div>
    </div>
  )
}

/** The edit screen, with what was added before when this one was started already */
function Open({ tpl, first, go, changed }: { tpl: ReadyTemplate; first: string; go: Go; changed: () => void }) {
  const [id] = useState(first), [draft, setDraft] = useState<ReadyDraft | null>(null), [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (id === 'new') return
    let off = false
    ask<ReadyDraft>(`${API}/${id}?draft=1`).then(d => { if (off) return; if (d.state === 'running' || d.state === 'ready') go(link({ job: id }), true); else setDraft(d) }, e => { if (!off) setProblem(e.message) })
    return () => { off = true }
  }, [id, go])
  if (problem) return <div className="rt-wrap rt-none"><h2>{problem}</h2><button type="button" className="rt-btn" onClick={() => go(link({ videos: '1' }))}>Go to My videos</button></div>
  if (id !== 'new' && !draft) return <div className="rt-wrap"><p className="rt-muted" aria-live="polite">Opening your files</p></div>
  return <Edit tpl={tpl} draft={draft} onJob={job => { go(link({ t: tpl.id, edit: job }), true); changed() }} onMade={job => go(link({ job }), true)} />
}

/** Asks first: what is made so far is lost */
function AskCancel({ onKeep, onCancel }: { onKeep: () => void; onCancel: () => void }) {
  return (
    <Dialog title="Cancel this video?" onClose={onKeep}>
      <p className="rt-muted">We stop making it. Your files and words are kept, so you can change them and make it again from the start.</p>
      <div className="rt-row"><button type="button" className="rt-btn" onClick={onKeep}>Keep making it</button><button type="button" className="rt-btn is-danger" onClick={onCancel}>Cancel video</button></div>
    </Dialog>
  )
}

function Mine({ videos, templates, go, changed }: { videos: ReadyVideo[]; templates: ReadyTemplate[]; go: Go; changed: () => Promise<void> }) {
  const [gone, setGone] = useState<ReadyVideo | null>(null), [stop, setStop] = useState<string | null>(null), [stopping, setStopping] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null), [now, setNow] = useState(() => Date.now())
  useEffect(() => { setNow(Date.now()) }, [videos])
  const act = async (what: Promise<unknown>) => { try { setProblem(null); await what } catch (e) { setProblem((e as Error).message) } await changed() }
  if (!videos.length) return <div className="rt-none"><h2>No videos yet</h2><p className="rt-muted">Pick a template and add your video. It will be here while it is made, and when it is ready.</p><button type="button" className="rt-btn" onClick={() => go(HOME)}>See the templates</button></div>
  return (
    <>
      {problem && <p className="rt-problem" role="alert">{problem}</p>}
      <ul className="rt-grid">
        {videos.map(v => {
          const x = templates.find(y => y.id === v.template), name = x?.name ?? 'Template', part = Math.round(v.done * 100), to = v.state === 'new' ? link({ t: v.template, edit: v.id }) : link({ job: v.id })
          const state = v.state === 'ready' ? 'ready, watch' : v.state === 'running' ? 'being made' : v.state === 'new' ? 'not finished, continue' : 'could not be made'
          return (
            <li key={v.id}>
              <a className={`rt-pic rt-vcover${v.state === 'ready' ? '' : ' is-dim'}`} href={to} aria-label={`${name}, ${state}`} onClick={e => { if (plain(e)) go(to) }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {v.state === 'ready' ? <video src={`${API}/${v.id}/file#t=2`} muted playsInline preload="metadata" /> : <img src={`${API}/preview/${v.template}/poster.jpg`} alt="" />}
                {v.state === 'ready' ? <><span className="rt-playmark"><Play size={20} fill="currentColor" aria-hidden="true" /></span>{x && <span className="rt-len">{clock(Math.ceil(x.seconds))}</span>}</>
                  : <span className="rt-state">{v.state === 'running' ? <>Being made, {part}%<span className="rt-bar"><i style={{ transform: `scaleX(${v.done})` }} /></span></> : v.state === 'new' ? 'Not finished' : 'Could not be made'}</span>}
              </a>
              <span className="rt-name">{name}</span>
              <span className="rt-sub" suppressHydrationWarning>{whenText(v.at, now)}</span>
              {v.state === 'failed' && v.error && <span className="rt-sub">{v.error}</span>}
              {v.state === 'running' && <div className="rt-row rt-vact"><button type="button" className="rt-btn is-quiet" disabled={stopping === v.id} aria-label={`Cancel ${name}, ${whenText(v.at, now)}`} onClick={() => setStop(v.id)}>{stopping === v.id ? 'Cancelling' : 'Cancel'}</button></div>}
              {v.state !== 'running' && (
                <div className="rt-row rt-vact">
                  {v.state === 'ready' ? <a className="rt-btn" href={`${API}/${v.id}/file?download=1`} download>Download</a>
                    : <button type="button" className="rt-btn" onClick={() => go(link({ t: v.template, edit: v.id }))}>{v.state === 'new' ? 'Continue' : 'Change my video'}</button>}
                  <button type="button" className="rt-btn is-quiet" aria-label={`Delete ${name}, ${whenText(v.at, now)}`} onClick={() => setGone(v)}>Delete</button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {stop && <AskCancel onKeep={() => setStop(null)} onCancel={() => { const id = stop; setStop(null); setStopping(id); void act(ask(`${API}/${id}/cancel`, { method: 'POST' })).then(() => setStopping(null)) }} />}
      {gone && (
        <Dialog title="Delete this video?" onClose={() => setGone(null)}>
          <p className="rt-muted">{templates.find(y => y.id === gone.template)?.name ?? 'Template'}, {whenText(gone.at, now)}. The video and the files you added to it are deleted. You cannot get them back.</p>
          <div className="rt-row"><button type="button" className="rt-btn" onClick={() => setGone(null)}>Keep it</button><button type="button" className="rt-btn is-danger" onClick={() => { const id = gone.id; setGone(null); void act(ask(`${API}/${id}`, { method: 'DELETE' })) }}>Delete video</button></div>
        </Dialog>
      )}
    </>
  )
}

/** The finished video. Templates open on a flash that looks like a fault when it stands still: it waits at 2 s and plays from the start */
function Finished({ src }: { src: string }) {
  const waiting = useRef(true)
  return <video src={src} controls playsInline preload="auto" onLoadedMetadata={e => { if (waiting.current) e.currentTarget.currentTime = 2 }} onPlay={e => { if (waiting.current) { waiting.current = false; e.currentTarget.currentTime = 0 } }} />
}

/** One video: being made, ready, or why it could not be made */
function OneVideo({ job, templates, go, changed }: { job: string; templates: ReadyTemplate[]; go: Go; changed: () => void }) {
  const [s, setS] = useState<ReadyStatus | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false), [asking, setAsking] = useState(false), [cancelled, setCancelled] = useState(false), running = s?.state === 'running'
  useEffect(() => {
    let off = false
    const look = async () => { try { const got = await ask<ReadyStatus>(`${API}/${job}`); if (!off) { setS(got); setProblem(null) } } catch (e) { if (!off) setProblem((e as Error).message) } }
    void look()
    const i = running ? setInterval(look, 1500) : undefined
    return () => { off = true; clearInterval(i) }
  }, [job, running])
  const act = async (what: () => Promise<void>) => { setBusy(true); setProblem(null); try { await what() } catch (e) { setProblem((e as Error).message) } setBusy(false) }
  if (!s) return problem ? <div className="rt-wrap rt-none"><h2>{problem}</h2><button type="button" className="rt-btn" onClick={() => go(link({ videos: '1' }))}>Go to My videos</button></div> : <div className="rt-wrap"><p className="rt-muted" aria-live="polite">Opening your video</p></div>
  const tpl = templates.find(t => t.id === s.template), part = Math.round(s.done * 100), left = s.left_s, poster = `${API}/preview/${s.template}/poster.jpg`
  // eslint-disable-next-line @next/next/no-img-element
  const still = <div className="rt-pic is-dim"><img src={poster} alt="" /></div>
  const change = () => go(link({ t: s.template, edit: job }))
  return (
    <div className="rt-wrap"><div className="rt-done">
      {s.state === 'ready' ? (
        <>
          <div className="rt-pic"><Finished src={`${API}/${job}/file`} /></div>
          <div>
            <h1>Your video is ready</h1><p className="rt-muted rt-lead">{tpl?.name}{tpl && `, ${Math.ceil(tpl.seconds)} seconds`}</p>
            {s.warnings.map(w => <p key={w} className="rt-warn">{w}</p>)}
            {problem && <p className="rt-problem" role="alert">{problem}</p>}
            <div className="rt-row">
              <a className="rt-go fill-btn" href={`${API}/${job}/file?download=1`} download><FillButtonContent>Download</FillButtonContent></a>
              <button type="button" className="rt-btn" disabled={busy} onClick={() => act(async () => { const c = await ask<{ job: string }>(`${API}/${job}/copy`, { method: 'POST' }); go(link({ t: s.template, edit: c.job })) })}>Change and make again</button>
            </div>
            <p className="rt-muted rt-where">It is saved in <button type="button" className="rt-inline" onClick={() => go(link({ videos: '1' }))}>My videos</button>. Making it again keeps this one too.</p>
          </div>
        </>
      ) : running ? (
        <>
          {still}
          <div>
            <h1>Making your video</h1><p className="rt-muted rt-lead">You can close this page. Your video will be in My videos when it is ready.</p>
            <div className="rt-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={part} aria-label="Making your video"><i style={{ transform: `scaleX(${s.done})` }} /></div>
            <p className="rt-barline"><span aria-live="polite">{s.step || 'Starting'}</span><span>{part}%{left ? `, about ${left > 75 ? many(Math.round(left / 60), 'minute') : 'a minute'} left` : ''}</span></p>
            {s.warnings.map(w => <p key={w} className="rt-warn">{w}</p>)}
            {problem && <p className="rt-problem" role="alert">{problem}</p>}
            <div className="rt-row"><button type="button" className="rt-btn" onClick={() => go(link({ videos: '1' }))}>Go to My videos</button><button type="button" className="rt-btn" disabled={busy} onClick={() => setAsking(true)}>{busy ? 'Cancelling' : 'Cancel'}</button><button type="button" className="rt-btn is-quiet" onClick={() => go(HOME)}>See other templates</button></div>
            {asking && <AskCancel onKeep={() => setAsking(false)} onCancel={() => { setAsking(false); void act(async () => { const now = await ask<ReadyStatus>(`${API}/${job}/cancel`, { method: 'POST' }); setCancelled(now.state === 'new'); setS(now); changed() }) }} />}
          </div>
        </>
      ) : (
        <>
          {still}
          <div>
            <h1>{s.state === 'new' ? (cancelled ? 'Cancelled' : 'This video is not finished') : 'We could not make this video'}</h1>
            <p className="rt-muted rt-lead">{s.state === 'new' ? (cancelled ? 'Your files and words are kept. Change them and make it again, or come back to it later in My videos.' : 'Your files are kept. Continue where you stopped.') : s.error}</p>
            {problem && <p className="rt-problem" role="alert">{problem}</p>}
            <div className="rt-row"><button type="button" className="rt-btn" onClick={change}>{s.state === 'new' ? 'Continue' : 'Change my video'}</button>
              {cancelled && s.state === 'new' && <button type="button" className="rt-btn is-quiet" onClick={() => go(link({ videos: '1' }))}>Go to My videos</button>}
              {s.state === 'failed' && <button type="button" className="rt-btn is-quiet" disabled={busy} onClick={() => act(async () => { setS(await ask<ReadyStatus>(`${API}/${job}`, json('POST', {}))); changed() })}><RotateCcw size={14} aria-hidden="true" />Try again</button>}</div>
          </div>
        </>
      )}
    </div></div>
  )
}
