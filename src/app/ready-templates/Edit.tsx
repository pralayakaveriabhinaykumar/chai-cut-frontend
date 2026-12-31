'use client'
/**
 * The edit screen of a ready template (spec 016). Every file goes to the job as soon as it is added, one after the other (`line`),
 * so a reload or closing the page loses nothing: the job is in My videos as "Not finished".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Upload } from 'lucide-react'
import { FillButtonContent } from '@/components/ui/fill-button'
import type { ReadyCaption, ReadyDraft, ReadyPlace, ReadyTemplate, ReadyWords } from '@/server/dev/readyTemplates'
import { API, Preview, useThumbs } from './Preview'
import { ask, Dialog, json, pickFiles } from './parts'
import { checkFile, clock, fillPlaces, isPhoto, many, nextStep, type WordsState } from './plan'
import { spotOf, type Spot } from './spots'

type Added = { name: string; url: string; still: boolean; part: number | null; file?: File }   // (part: how much of it has arrived; null: all)
type Words = { state: WordsState; captions: ReadyCaption[] }
const NONE: Words = { state: 'none', captions: [] }
const VIDEO = 'video/mp4,video/quicktime,video/webm,.mkv,.m4v', PHOTO = 'image/jpeg,image/png,image/webp', BOTH = `${VIDEO},${PHOTO}`

/** How long a video is; null when the browser cannot open it (the maker may still) */
const lengthOf = (url: string) => new Promise<number | null>(ok => {
  const v = document.createElement('video'), end = (s: number | null) => { clearTimeout(t); ok(s) }, t = setTimeout(() => ok(null), 8000)
  v.preload = 'metadata'
  v.onloadedmetadata = () => end(Number.isFinite(v.duration) ? v.duration : null)
  v.onerror = () => end(null)
  v.src = url
})

export function Edit({ tpl, draft, onJob, onMade }: { tpl: ReadyTemplate; draft: ReadyDraft | null; onJob: (job: string) => void; onMade: (job: string) => void }) {
  const job = useRef<string | null>(draft?.job ?? null), line = useRef<Promise<unknown>>(Promise.resolve()), here = useRef(true), urls = useRef<string[]>([])
  const [files, setFiles] = useState<Record<string, Added>>(() => Object.fromEntries(Object.entries(draft?.files ?? {}).map(([slot, f]) => [slot, { ...f, url: `${API}/${draft!.job}/file?slot=${slot}`, part: null }])))
  const [seconds, setSeconds] = useState<number | null>(null), [start, setStart] = useState(draft?.start_s ?? 0)
  const [words, setWords] = useState<Words>(() => draft?.words.state === 'ready' ? { state: 'ready', captions: draft.words.captions } : draft?.words.state === 'running' ? { state: 'reading', captions: [] } : NONE)
  const [tab, setTab] = useState<'media' | 'words'>('media'), [sel, setSel] = useState('video'), [spot, setSpot] = useState<Spot | null>(null)
  const [problem, setProblem] = useState<string | null>(null), [asking, setAsking] = useState(false), [making, setMaking] = useState(false), [over, setOver] = useState(false)
  const thumbs = useThumbs(tpl.id, tpl.places), tabs = useRef<HTMLDivElement>(null), strip = useRef<HTMLDivElement>(null)
  const video = files.video, place = tpl.places.find(p => p.id === sel) ?? null, need = tpl.seconds
  const sending = Object.values(files).find(f => f.part !== null), added = tpl.places.filter(p => files[p.id]).length
  const step = nextStep({ video: !!video, sending: !!sending, words: words.state }), listening = words.state === 'reading'

  useEffect(() => { here.current = true; const all = urls.current; return () => { here.current = false; for (const u of all) URL.revokeObjectURL(u) } }, [])
  // (opened again: how long the main video is)
  const kept = draft?.files.video ? `${API}/${draft.job}/file?slot=video` : null
  useEffect(() => { if (kept) void lengthOf(kept).then(s => { if (here.current) setSeconds(s) }) }, [kept])

  // (the picked place is always in sight in the row; only the row moves, not the page)
  useEffect(() => {
    const row = strip.current, cell = row?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (!row || !cell) return
    const l = cell.offsetLeft - row.offsetLeft - 6, r = l + cell.offsetWidth + 12
    if (l < row.scrollLeft) row.scrollLeft = l; else if (r > row.scrollLeft + row.clientWidth) row.scrollLeft = r - row.clientWidth
  }, [sel, tab])

  const queue = useCallback(<T,>(what: () => Promise<T>): Promise<T> => { const p = line.current.then(what, what); line.current = p.catch(() => {}); return p }, [])
  const drop = (slot: string, only?: Added) => setFiles(f => { if (only && f[slot] !== only && f[slot]?.file !== only.file) return f; const { [slot]: _gone, ...rest } = f; return rest })

  const send = (slot: string, a: Added) => queue(async () => {
    if (!job.current) { job.current = (await ask<{ job: string }>(API, json('POST', { template: tpl.id }))).job; if (here.current) onJob(job.current) }
    const mark = (part: number | null) => setFiles(f => (f[slot]?.file === a.file ? { ...f, [slot]: { ...f[slot], part } } : f))
    await new Promise<void>((ok, no) => {
      const x = new XMLHttpRequest()
      x.open('PUT', `${API}/${job.current}/file?${new URLSearchParams({ slot, name: a.name })}`)
      x.upload.onprogress = e => { if (e.lengthComputable) mark(e.loaded / e.total) }
      x.onload = () => { if (x.status < 300) return ok(); let m = ''; try { m = JSON.parse(x.responseText).error } catch { /* not told */ } no(new Error(m || 'The file did not arrive. Please try again.')) }
      x.onerror = () => no(new Error('The file did not arrive. Please try again.'))
      x.send(a.file)
    })
    mark(null)
  }).catch(e => { drop(slot, a); setProblem((e as Error).message) })

  const hold = (slot: string, file: File) => {
    const url = URL.createObjectURL(file), a: Added = { name: file.name, url, still: isPhoto(file.name), part: 0, file }
    urls.current.push(url); setFiles(f => ({ ...f, [slot]: a })); void send(slot, a)
  }
  const addVideo = async (file: File) => {
    setTab('media'); setSel('video'); setSpot(null)
    const bad = checkFile(null, file.name, file.size)
    if (bad) return setProblem(bad)
    const url = URL.createObjectURL(file), s = await lengthOf(url)
    URL.revokeObjectURL(url)
    if (s !== null && s < need - 0.05) return setProblem(`This template needs ${Math.ceil(need)} seconds of video. Yours has ${Math.floor(s)}. Please add a longer one.`)
    setProblem(null); setSeconds(s); setStart(0); setWords(NONE); hold('video', file)
  }
  const go = (id: string) => { const p = tpl.places.find(q => q.id === id); setTab('media'); setSel(id); setSpot(p ? spotOf(tpl.id, p) : null); setProblem(null) }
  const addTo = (p: ReadyPlace, file: File) => { go(p.id); const bad = checkFile(p, file.name, file.size); if (bad) return setProblem(bad); hold(p.id, file) }
  const addMany = (list: File[]) => {
    const ok = list.filter(f => !checkFile({ id: '', kind: 'clip', label: '' }, f.name, f.size)), { put } = fillPlaces(tpl.places, new Set(Object.keys(files)), ok.map(f => f.name)), left = list.length - put.length
    if (put.length) go(put[put.length - 1].place)
    for (const { place: to, file } of put) hold(to, ok[file])
    setProblem(left ? `${many(left, 'file')} did not fit. The places for ${left === 1 ? 'it' : 'them'} are full, or the file is too big or not a photo or video.` : null)
  }
  const remove = (slot: string) => {
    drop(slot); setProblem(null)
    if (slot === 'video') { setWords(NONE); setSeconds(null); setStart(0) }
    void queue(async () => { if (job.current) await ask(`${API}/${job.current}/file?slot=${slot}`, { method: 'DELETE' }) }).catch(e => setProblem((e as Error).message))
  }

  /** The words said in the chosen part. fresh false: they are being read already (the page was opened again) */
  const listen = useCallback(async (fresh: boolean, from: number) => {
    setWords({ state: 'reading', captions: [] })
    try {
      let w = await queue(() => ask<ReadyWords>(`${API}/${job.current}/words`, fresh ? json('POST', { start_s: from }) : undefined))
      while (w.state === 'running') { await new Promise(r => setTimeout(r, 1200)); if (!here.current) return; w = await ask<ReadyWords>(`${API}/${job.current}/words`) }
      if (w.state !== 'ready') throw new Error(w.error || 'We could not read the words of your video. Please try again.')
      setWords({ state: 'ready', captions: w.captions })
    } catch (e) { if (here.current) { setProblem((e as Error).message); setWords({ state: 'failed', captions: [] }) } }
  }, [queue])
  const resume = useRef(draft?.words.state === 'running')
  useEffect(() => { if (resume.current) { resume.current = false; void listen(false, 0) } }, [listen])
  const openWords = () => { setTab('words'); setSpot(null); setProblem(null); if (video && words.state === 'none') void listen(true, start) }
  const saveWords = () => { if (job.current && words.state === 'ready') return queue(() => ask(`${API}/${job.current}/words`, json('PUT', { captions: words.captions }))) }

  const pickVideo = () => pickFiles(VIDEO, false, f => void addVideo(f[0]))
  const next = () => { if (step.act === 'video') pickVideo(); else if (step.act === 'words') openWords(); else if (step.act === 'make') setAsking(true) }
  const make = async () => {
    setMaking(true)
    try { await saveWords(); await queue(() => ask(`${API}/${job.current}`, json('POST', { start_s: start }))); onMade(job.current!) }
    catch (e) { setProblem((e as Error).message); setAsking(false); setMaking(false) }
  }
  const dropping = (then: (f: File[]) => void) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation() },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setOver(false); const f = [...e.dataTransfer.files]; if (f.length) then(f) },
  })
  const box = (then: (f: File[]) => void) => ({ ...dropping(then), onDragEnter: () => setOver(true), onDragLeave: () => setOver(false), className: `rt-drop${over ? ' is-over' : ''}` })

  return (
    <div className="rt-edit" onDragOver={e => e.preventDefault()} onDrop={e => e.preventDefault()}>
      <div className="rt-edit-top">
        <div><h1>{tpl.name}</h1><p className="rt-muted" aria-live="polite">{step.hint}</p></div>
        <div className="rt-stick"><button type="button" className="rt-go fill-btn" disabled={!step.act} onClick={next}><FillButtonContent>{step.label}</FillButtonContent></button></div>
      </div>
      <div className="rt-edit-body">
        <Preview tpl={tpl} spot={spot} small />
        <div className="rt-side">
          <div className="rt-tabs" role="tablist" aria-label="What to change" ref={tabs}
            onKeyDown={e => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; const to = tab === 'media' ? 'words' : 'media'; if (to === 'words') openWords(); else go('video'); tabs.current?.querySelector<HTMLElement>(`#rt-tab-${to}`)?.focus() }}>
            <button type="button" role="tab" id="rt-tab-media" aria-controls="rt-panel" aria-selected={tab === 'media'} tabIndex={tab === 'media' ? 0 : -1} onClick={() => go('video')}>Media</button>
            <button type="button" role="tab" id="rt-tab-words" aria-controls="rt-panel" aria-selected={tab === 'words'} tabIndex={tab === 'words' ? 0 : -1} onClick={openWords}>Words{video && words.state !== 'ready' && <span className="rt-dot"><span className="rt-vh">, to check</span></span>}</button>
          </div>

          <div className="rt-panel" id="rt-panel" role="tabpanel" aria-labelledby={`rt-tab-${tab}`}>
            {problem && <p className="rt-problem" role="alert">{problem}</p>}
            {tab === 'media' && !place && (
              <>
                <h2>Your main video<span className="rt-tag">Needed</span></h2>
                {video ? (
                  <Item a={video} at={start}>
                    {seconds !== null && <p className="rt-muted">{clock(seconds)} long</p>}
                    {seconds !== null && seconds - need > 1 && (
                      <label className="rt-start">
                        <span>Uses <b>{clock(start)}</b> to <b>{clock(Math.ceil(start + need))}</b>. {listening ? 'You can change this when the words are read.' : 'Slide to choose another part.'}</span>
                        <input type="range" min={0} max={Math.floor(seconds - need)} step={1} value={start} disabled={listening} onChange={e => { setStart(Number(e.target.value)); setWords(NONE) }} />
                      </label>
                    )}
                    <div className="rt-row"><button type="button" className="rt-btn" disabled={listening} onClick={pickVideo}>Change</button><button type="button" className="rt-btn is-quiet" disabled={listening} onClick={() => remove('video')}>Remove</button></div>
                  </Item>
                ) : (
                  <button type="button" onClick={pickVideo} {...box(f => void addVideo(f[0]))}>
                    <Upload size={22} aria-hidden="true" /><b>Add your main video</b>
                    <span>{whoIn(tpl.id)}, {Math.ceil(need)} seconds or more. MP4 or MOV, up to 500 MB.</span>
                  </button>
                )}
                <p className="rt-muted rt-after">Then pick any place below to add a picture, a clip or your logo. You can leave them all empty.</p>
              </>
            )}
            {tab === 'media' && place && (
              <>
                <div className="rt-between"><h2>{place.label}<span className="rt-tag">Optional</span></h2><button type="button" className="rt-btn is-quiet" onClick={() => go('video')}>Back to main video</button></div>
                {files[place.id] ? (
                  <Item a={files[place.id]}>
                    <p className="rt-muted">{about(place)}</p>
                    <div className="rt-row"><button type="button" className="rt-btn" onClick={() => pickFiles(place.kind === 'clip' ? BOTH : PHOTO, false, f => addTo(place, f[0]))}>Change</button><button type="button" className="rt-btn is-quiet" onClick={() => remove(place.id)}>Remove</button></div>
                  </Item>
                ) : (
                  <>
                    <button type="button" onClick={() => pickFiles(place.kind === 'clip' ? BOTH : PHOTO, false, f => addTo(place, f[0]))} {...box(f => (f.length > 1 ? addMany(f) : addTo(place, f[0])))}>
                      <Upload size={22} aria-hidden="true" /><b>{place.kind === 'clip' ? 'Add a clip or photo' : place.kind === 'logo' ? 'Add your logo' : 'Add a picture'}</b>
                      <span>{about(place)}</span>
                    </button>
                    <p className="rt-muted rt-after">{place.kind === 'clip' ? 'If you leave it empty, your main video shows here.' : place.kind === 'logo' ? 'If you leave it empty, no logo shows.' : 'If you leave it empty, nothing shows here.'}</p>
                  </>
                )}
              </>
            )}
            {tab === 'words' && (
              <>
                <h2>{listening ? 'Listening to your video' : 'Words on screen'}</h2>
                {!video ? (
                  <><p className="rt-muted rt-say">What is said in your main video appears here, so you can correct it before the video is made.</p><button type="button" className="rt-btn" onClick={pickVideo}>Add your main video</button></>
                ) : listening ? (
                  <p className="rt-muted rt-say" aria-live="polite">{video.part !== null ? 'We start when your video has arrived. ' : ''}The words will be here in about half a minute.</p>
                ) : words.state !== 'ready' ? (
                  <><p className="rt-muted rt-say">The words are not read yet.</p><button type="button" className="rt-btn" onClick={() => { setProblem(null); void listen(true, start) }}>{words.state === 'failed' ? 'Try again' : 'Read the words'}</button></>
                ) : words.captions.length ? (
                  <>
                    <p className="rt-muted rt-say">Correct any word that is wrong. Empty a box to leave that word out. Press a time to see that moment in the template.</p>
                    <ol className="rt-words">
                      {words.captions.map((c, i) => {
                        const at = (c.at_ms / 1000).toFixed(1)
                        return (
                          <li key={`${c.scene}:${c.line}`}>
                            <button type="button" aria-label={`Show ${at} seconds`} onClick={() => setSpot({ at: c.at_ms / 1000 + 0.15, box: null })}>{at} s</button>
                            <input type="text" value={c.text} maxLength={40} autoComplete="off" spellCheck={false} aria-label={`Words at ${at} seconds`} onBlur={() => { void saveWords()?.catch(e => setProblem((e as Error).message)) }}
                              onChange={e => { const text = e.target.value; setWords(w => ({ ...w, captions: w.captions.map((q, k) => (k === i ? { ...q, text } : q)) })) }} />
                          </li>
                        )
                      })}
                    </ol>
                  </>
                ) : <p className="rt-muted rt-say">We did not hear any words in this part, so no captions will show. You can choose another part of your video in Media.</p>}
              </>
            )}
          </div>

          <section className="rt-places" aria-label="Places in the video" {...dropping(addMany)}>
            <div className="rt-between"><h2>Places in the video<span className="rt-tag">{added} of {tpl.places.length} added, all optional</span></h2><button type="button" className="rt-btn" onClick={() => pickFiles(BOTH, true, addMany)}><Plus size={16} aria-hidden="true" />Add many</button></div>
            <div className="rt-strip" ref={strip}>
              <Cell id="video" label="Main video" a={video} at={start} on={tab === 'media' && sel === 'video'} go={go} img={`${API}/preview/${tpl.id}/poster.jpg`} {...dropping(f => void addVideo(f[0]))} />
              {tpl.places.map(p => <Cell key={p.id} id={p.id} label={p.label.replace(/^Your (picture|clip)/, (_, k: string) => k[0].toUpperCase() + k.slice(1))} a={files[p.id]} on={tab === 'media' && sel === p.id} go={go} img={thumbs[p.id]} zoom={p.kind === 'picture' ? spotOf(tpl.id, p).box : null}
                time={p.kind === 'clip' ? `${p.seconds} s` : p.kind === 'picture' ? clock((p.from_frame ?? 0) / 30) : undefined} {...dropping(f => (f.length > 1 ? addMany(f) : addTo(p, f[0])))} />)}
            </div>
          </section>
        </div>
      </div>

      {asking && (
        <Dialog title="Make this video?" onClose={() => setAsking(false)}>
          <ul>
            <li><span>Main video</span><span>{clock(start)} to {clock(Math.ceil(start + need))}</span></li>
            <li><span>Words</span><span>{words.captions.some(c => c.text.trim()) ? 'Read' : 'None'}</span></li>
            <li><span>Pictures, clips and logo</span><span>{added} added, {tpl.places.length - added} empty</span></li>
            <li><span>Sound</span><span>The template&apos;s own</span></li>
          </ul>
          <p className="rt-muted">It can take about 20 minutes. You can close the page and find it later in My videos.</p>
          <div className="rt-row"><button type="button" className="rt-btn" onClick={() => setAsking(false)}>Keep editing</button><button type="button" className="rt-go fill-btn" disabled={making} onClick={make}><FillButtonContent>{making ? 'Starting' : 'Make my video'}</FillButtonContent></button></div>
        </Dialog>
      )}
    </div>
  )
}

export const whoIn = (template: string) => (template === 'red-story' ? 'One person talking' : 'One or more people talking')
const about = (p: ReadyPlace) => p.kind === 'clip' ? `Fills the screen for ${p.seconds} seconds, at ${clock((p.from_frame ?? 0) / 30)}. A video or a photo.`
  : p.kind === 'logo' ? 'Shows where the white frame is in the preview. A PNG with a clear background looks best.' : `A photo that comes in at ${clock((p.from_frame ?? 0) / 30)}. The white frame in the preview shows where.`

function Media({ a, at }: { a: Added; at?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return a.still ? <img src={a.url} alt="" /> : <video src={`${a.url}#t=${at || 0.1}`} muted playsInline preload="metadata" />
}
function Item({ a, at, children }: { a: Added; at?: number; children: React.ReactNode }) {
  return (
    <div className="rt-item">
      <div className="rt-item-pic"><Media a={a} at={at} /></div>
      <div className="rt-item-text"><h3 title={a.name}>{a.name}</h3>{a.part !== null && <p className="rt-muted" aria-live="polite">Adding, {Math.round(a.part * 100)}%</p>}{children}</div>
    </div>
  )
}

/** A picture's card cut out of the template's frame, so that every place looks like itself */
const cutOut = ([l, t, w, h]: [number, number, number, number]): React.CSSProperties => { const W = 7000 / w, H = (W * 16) / 9; return { inset: 'auto', maxWidth: 'none', width: W, height: H, left: 38 - (W * (l + w / 2)) / 100, top: 50 - (H * (t + h / 2)) / 100, opacity: 0.6 } }

function Cell({ id, label, a, at, on, go, img, zoom, time, ...dnd }: { id: string; label: string; a?: Added; at?: number; on: boolean; go: (id: string) => void; img?: string; zoom?: Spot['box']; time?: string } & Pick<React.HTMLAttributes<HTMLButtonElement>, 'onDrop' | 'onDragOver'>) {
  const cut = useMemo(() => (zoom ? cutOut(zoom) : undefined), [zoom])
  return (
    <button type="button" className={`rt-cell${a ? '' : ' is-empty'}`} aria-pressed={on} aria-label={`${label}${time ? `, ${time}` : ''}, ${a ? (a.part === null ? 'added' : 'being added') : 'empty'}`} onClick={() => go(id)} {...dnd}>
      <span className="rt-cell-pic">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {a ? <Media a={a} at={at} /> : <>{img && <img src={img} alt="" style={cut} />}<span className="rt-plus"><Plus size={14} aria-hidden="true" /></span></>}
        {a && a.part !== null && <span className="rt-cell-bar"><i style={{ transform: `scaleX(${a.part})` }} /></span>}
        {time && <time>{time}</time>}
      </span>
      <span>{label}</span>
    </button>
  )
}
