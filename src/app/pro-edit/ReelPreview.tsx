'use client'

// The reel as it would be, played from its clips: each cut's stretch of film at its speed, framed as the renderer frames it, over the song,
// with its words drawn by the renderer's own page. The ways from shot to shot and the effects are shown roughly (reelFx.ts seenAt); so are colours that are chosen here.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { RENDERER_PAGE } from '@/components/editor/GraphicFrame'
import { lookOf, seenAt, type Seen } from './reelFx'
import { byWord, kindOf, underVoice, viewAt } from './reelKinds'
import { dressed, filmAt, laid, played, titlesIn, totalOf, type Draft, type Laid, type ReelPanel, type Scene } from './reelCuts'

export interface Player { seek: (frame: number) => void; play: () => void; pause: () => void }
interface Slot { box: HTMLDivElement; video: HTMLVideoElement; hide: HTMLDivElement; sig: string; cut: Laid | null }
const sigOf = (c: Laid) => `${c.n} ${c.window} ${c.parts[0].start_ms} ${c.parts[c.parts.length - 1].end_ms} ${c.frames}`
const gain = (db: number) => Math.min(1, 0.6 * 10 ** (db / 20))
interface Word { from: number; frames: number; scene: Scene; key: string }

export const ReelPreview = forwardRef<Player, { panel: ReelPanel; draft: Draft; clips: Record<string, string | null>; song: string | null; onFrame: (frame: number) => void; onPlaying: (on: boolean) => void }>(function ReelPreview({ panel, draft, clips, song, onFrame, onPlaying }, ref) {
  const stage = useRef<HTMLDivElement>(null), slots = useRef<Slot[]>([]), audio = useRef<HTMLAudioElement>(null), speech = useRef<HTMLAudioElement>(null), /** The words drawn over it: titles, and the spoken words under them */ pages = useRef<(HTMLIFrameElement | null)[]>([])
  // (a song under a voice goes round, and is not what the pictures follow)
  const kind = kindOf(panel), under = underVoice(panel) || kind === 'steps'
  const frame = useRef(0), playing = useRef(false), clock = useRef({ at: 0, from: 0 }), shown = useRef<Slot | null>(null), /** What is asked for is what is seen */ settled = useRef(false)
  const [size, setSize] = useState(0), [loaded, setLoaded] = useState([false, false]), [lost, setLost] = useState(false)
  const cuts = useMemo(() => played(laid(panel, draft)), [panel, draft]), reel = totalOf(draft), card = panel.end && draft.end?.on ? panel.end : null, total = reel + (card?.frames ?? 0)
  // the words on it, each with its scene as it would be drawn
  const words = useMemo(() => [
    ...titlesIn(panel, draft).filter(t => t.on && !t.gone && !t.unseen && t.scene && t.text.trim()).map(t => ({ from: t.from, frames: t.frames, scene: dressed(t.scene!, t, t.frames) })),
    ...(card ? [{ from: reel, frames: card.frames, scene: { ...card.scene, data: { ...card.scene.data, text: draft.end!.text } } as Scene }] : []),
  ].map(w => ({ ...w, key: JSON.stringify(w.scene) })), [panel, draft, card, reel])
  // (what is said, written on the screen: it stays where it is, as the voice does)
  const lines = useMemo(() => (panel.captions ?? []).map(l => ({ from: l.from, frames: Math.round(l.scene.duration_ms * 30 / 1000), scene: l.scene, key: JSON.stringify(l.scene) })), [panel])
  const now = useRef({ cuts, words, lines, total, reel, draft }); now.current = { cuts, words, lines, total, reel, draft }
  const drawn = useRef([{ want: '', ready: '' }, { want: '', ready: '' }])

  /** The film of a cut in one of the two players, at a moment of it */
  function prepare(s: Slot, c: Laid, ms: number) {
    const url = clips[c.clip] ?? ''
    if (s.video.dataset.url !== url) { s.video.dataset.url = url; s.video.src = url; s.video.load() }
    s.sig = sigOf(c); s.cut = c
    s.video.currentTime = Math.max(0, ms / 1000)
    s.hide.replaceChildren(...(c.hide ?? []).map(h => { const e = document.createElement('i'); e.dataset.from = String(h.from_ms); e.dataset.to = String(h.to_ms); Object.assign(e.style, { left: `${h.box[0] * 100}%`, top: `${h.box[1] * 100}%`, width: `${h.box[2] * 100}%`, height: `${h.box[3] * 100}%` }); return e }))
  }
  /** Framed as python/reel.py `place` does it: filled, `x` across, no further than the picture goes */
  function frameIt(s: Slot, k: number, look: Seen) {
    if (kind === 'steps') return frameStep(s, k)
    const c = s.cut!, v = s.video, W = stage.current!.clientWidth, H = stage.current!.clientHeight, info = panel.clips[c.clip], vw = v.videoWidth || info?.width || 1920, vh = v.videoHeight || info?.height || 1080
    const [bx, by, bw, bh] = c.box, p = c.frames > 1 ? k / (c.frames - 1) : 0, w = vw * bw, h = vh * bh, cx = c.x[0] + (c.x[1] - c.x[0]) * p * p * (3 - 2 * p)
    const scale = c.fit ? W / (w * (c.fit[1] - c.fit[0])) : Math.max(W / w, H / h) * (c.zoom[0] + (c.zoom[1] - c.zoom[0]) * p) * look.near, half = W / 2 / scale
    const x = c.fit ? w * (c.fit[0] + c.fit[1]) / 2 : w > 2 * half ? Math.min(Math.max(cx * w, half), w - half) : w / 2
    Object.assign(s.box.style, { width: `${vw * scale}px`, height: `${vh * scale}px`, transform: `translate(${W / 2 - (bx * vw + x) * scale + look.x * W}px, ${H / 2 - (by * vh + h / 2) * scale + look.y * H}px)${look.turn ? ` rotate(${look.turn}deg)` : ''}`, transformOrigin: look.turn ? `${(bx * vw + x) * scale}px ${(by * vh + h / 2) * scale}px` : '', clipPath: c.fit ? `inset(${by * 100}% 0 ${(1 - by - bh) * 100}% 0)` : '' })
  }
  /** A tutorial: the recording in its place on the screen, gone close to where something is done */
  function frameStep(s: Slot, k: number) {
    const c = s.cut!, W = stage.current!.clientWidth / 1080, info = panel.clips[c.clip], vw = s.video.videoWidth || info?.width || 1920, vh = s.video.videoHeight || info?.height || 1080
    const [ax, ay, aw, ah] = c.area ?? panel.cuts.find(x => x.clip === c.clip)?.area ?? [0, 0, 1080, 1920], v = viewAt(c.area ? c.path : undefined, k + (now.current.draft.cuts[c.i]?.skip ?? 0)), scale = aw * W / (vw * v.w), left = (ax + aw / 2) * W - v.x * vw * scale, top = (ay + ah / 2) * W - v.y * vh * scale
    Object.assign(s.box.style, { width: `${vw * scale}px`, height: `${vh * scale}px`, transform: `translate(${left}px, ${top}px)`, transformOrigin: '', clipPath: `inset(${Math.max(0, ay * W - top)}px ${Math.max(0, left + vw * scale - (ax + aw) * W)}px ${Math.max(0, top + vh * scale - (ay + ah) * W)}px ${Math.max(0, ax * W - left)}px)` })
  }
  /** The words of one page, one scene at a time; the next is made ready early */
  function write(page: number, words: Word[], at: number) {
    const w = words.find(w => at >= w.from && at < w.from + w.frames) ?? words.find(w => w.from > at) ?? null, box = pages.current[page], d = drawn.current[page]
    if (!box) return
    const here = !!w && at >= w.from, t = w ? Math.max(0, at - w.from) * 1000 / 30 : 0
    if (w && loaded[page] && d.want !== w.key) { d.want = w.key; d.ready = ''; box.contentWindow?.postMessage({ type: 'scene:setup', id: w.key, scene: w.scene, width: 1080, height: 1920, fontDir: `${window.location.origin}/caption-fonts`, t }, '*') }
    const ok = here && d.ready === w!.key
    box.style.opacity = ok ? '1' : '0'
    if (ok) box.contentWindow?.postMessage({ type: 'scene:frame', t }, '*')
  }
  /** The voice at a picture of the reel: a stretch of the clip it was said in */
  function speak(f: number) {
    const a = speech.current, t = f * 1000 / 30, p = panel.voice?.parts.find(p => t >= p.at_ms && t < p.at_ms + p.end_ms - p.start_ms), url = p && clips[p.clip]
    if (!a) return
    if (!p || !url || !playing.current) { a.pause(); return }
    if (a.dataset.url !== url) { a.dataset.url = url; a.src = url }
    const want = (p.start_ms + t - p.at_ms) / 1000
    if (!a.seeking && Math.abs(a.currentTime - want) > 0.12) a.currentTime = want
    if (a.paused) a.play().catch(() => {})
  }
  function draw(f: number) {
    const { cuts, words, lines, reel, total, draft } = now.current, at = Math.max(0, Math.min(f, total - 1)), inReel = Math.min(at, reel - 1), c = cuts.find(c => inReel < c.from + c.frames) ?? cuts[cuts.length - 1]
    if (!c || slots.current.length < 2) return
    frame.current = at
    const k = inReel - c.from, look = seenAt(c.enter, c.fx, Math.floor(k)), stands = look.k !== Math.floor(k), film = filmAt(c.parts, stands ? look.k : k), sig = sigOf(c), [a, b] = slots.current, still = !playing.current || at >= reel
    let s = a.sig === sig ? a : b.sig === sig ? b : null
    if (!s) { s = shown.current === a ? b : a; prepare(s, c, film.ms) }
    // (the one before stays until this one has a picture)
    if (shown.current !== s && (s.video.readyState >= 2 && !s.video.seeking || !shown.current)) { shown.current = s; for (const o of slots.current) { o.box.style.opacity = o === s ? '1' : '0'; if (o !== s) { o.video.pause(); o.video.muted = true } } }
    if (still) { s.video.pause(); if (Math.abs(s.video.currentTime * 1000 - film.ms) > 12 && !s.video.seeking) s.video.currentTime = film.ms / 1000 }
    else {
      const rate = Math.max(0.1, Math.min(8, film.rate)); if (s.video.playbackRate !== rate) s.video.playbackRate = rate
      s.video.muted = !(kind === 'music' ? c.leads : byWord(panel)) || shown.current !== s
      if (Math.abs(s.video.currentTime * 1000 - film.ms) > (stands ? 70 : 220) && !s.video.seeking) s.video.currentTime = film.ms / 1000
      if (s.video.paused) s.video.play().catch(() => {})
    }
    if (audio.current) audio.current.volume = kind === 'dance' ? 1 : gain(draft.song.db) * (panel.voice || kind === 'music' && c.leads ? 0.25 : 1)
    for (const e of s.hide.children as HTMLCollectionOf<HTMLElement>) e.style.display = film.ms >= Number(e.dataset.from) - 40 && film.ms <= Number(e.dataset.to) + 40 ? 'block' : 'none'
    frameIt(s, k, look)
    const over = stage.current!.style; over.setProperty('--white', String(at < reel ? look.white : 0)); over.setProperty('--black', String(at < reel ? look.black : 0)); { const l = lookOf(c.look); s.video.style.filter = l.filter ?? ''; over.setProperty('--tint', l.tint?.startsWith('linear') ? l.tint : `linear-gradient(${l.tint ?? 'transparent'}, ${l.tint ?? 'transparent'})`) }; over.setProperty('--bars', `${look.bars * 100}%`); stage.current!.classList.toggle('rk-screen--photo', look.photo)
    stage.current!.classList.toggle('rk-screen--card', at >= reel); stage.current!.classList.toggle('rk-screen--fit', !!c.fit)
    // the next cut waits in the other player
    const next = cuts[cuts.indexOf(c) + 1], other = s === a ? b : a
    if (playing.current && next && other !== shown.current && other.sig !== sigOf(next) && shown.current === s) prepare(other, next, next.parts[0].start_ms)
    // the words
    write(0, words, at); write(1, lines, at)
    settled.current = shown.current === s && !s.video.seeking && s.video.readyState >= 2
  }
  const go = useRef(draw), say = useRef(speak); go.current = draw; say.current = speak

  /** Where its song is at a picture of the reel, in seconds */
  const songAt = (draft: Draft, f: number) => { const t = (draft.from_ms + f * 1000 / 30) / 1000, long = audio.current?.duration; return under && long && Number.isFinite(long) ? t % long : t }
  function stop() { if (!playing.current) return; playing.current = false; audio.current?.pause(); speech.current?.pause(); onPlaying(false); go.current(frame.current); onFrame(frame.current) }
  function begin() {
    const { total, draft } = now.current
    if (frame.current >= total - 2) frame.current = 0
    playing.current = true; clock.current = { at: performance.now(), from: frame.current }
    const a = audio.current
    if (a && song && draft.song.on) { a.currentTime = songAt(draft, frame.current); a.play().catch(() => {}) }
    onPlaying(true)
  }
  useImperativeHandle(ref, () => ({ seek: f => { frame.current = f; clock.current = { at: performance.now(), from: f }; if (playing.current && audio.current && now.current.draft.song.on) audio.current.currentTime = songAt(now.current.draft, f); go.current(f); onFrame(f) }, play: begin, pause: stop }))

  const came = (page: number) => setLoaded(v => v[page] ? v : v.map((x, i) => x || i === page))
  useEffect(() => {
    const el = stage.current!, look = () => { setSize(el.clientWidth); go.current(frame.current) }, watch = new ResizeObserver(look)
    slots.current = [...el.querySelectorAll<HTMLDivElement>('.rk-film')].map(box => ({ box, video: box.querySelector('video')!, hide: box.querySelector('.rk-hide')!, sig: '', cut: null })); shown.current = null
    watch.observe(el); look()
    let raf = 0, told = 0, last = 0
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick)
      if (playing.current) {
        const a = audio.current, { draft, total } = now.current, by = clock.current.from + (t - clock.current.at) * 30 / 1000, heard = a && !under && !a.paused && !a.seeking && a.readyState >= 3 ? (a.currentTime * 1000 - draft.from_ms) * 30 / 1000 : null
        // (the song is the clock, where it plays: pictures follow what is heard)
        const f = heard !== null && Math.abs(heard - by) < 15 ? heard : by
        if (heard !== null && Math.abs(heard - by) > 1.5) clock.current = { at: t, from: f }
        if (f >= total) { frame.current = total - 1; stop(); return }
        go.current(f); say.current(f); if (t - told > 60) { told = t; onFrame(f) }
      } else if (t - last > 90 && !settled.current) { last = t; go.current(frame.current) }
    }
    raf = requestAnimationFrame(tick)
    const heard = (e: MessageEvent) => { const page = pages.current.findIndex(x => x && x.contentWindow === e.source); if (page < 0) return; if (e.data?.type === 'scene:loaded') came(page); else if (e.data?.type === 'scene:ready' && e.data.id === drawn.current[page].want) { drawn.current[page].ready = e.data.id; go.current(frame.current) } }
    window.addEventListener('message', heard)
    return () => { cancelAnimationFrame(raf); watch.disconnect(); window.removeEventListener('message', heard); playing.current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // changed: shown at once, and the song goes on from its new place
  useEffect(() => {
    if (playing.current && audio.current) { if (draft.song.on) { audio.current.currentTime = songAt(draft, frame.current); audio.current.play().catch(() => {}) } else audio.current.pause() }
    go.current(Math.min(frame.current, total - 1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, loaded, total])

  return (
    <div className={`rk-screen${kind === 'steps' ? ' rk-screen--steps' : ''}`} ref={stage} onClick={() => playing.current ? stop() : begin()}>
      {[0, 1].map(i => <div key={i} className="rk-film"><video muted playsInline preload="auto" onLoadedData={() => go.current(frame.current)} onSeeked={() => go.current(frame.current)} onError={() => setLost(true)} /><div className="rk-hide" /></div>)}
      <div className="rk-tint" aria-hidden="true" /><div className="rk-over" aria-hidden="true" />
      {(lines.length ? [1, 0] : [0]).map(page => <iframe key={page} ref={x => { pages.current[page] = x }} src={RENDERER_PAGE} title="The words" sandbox="allow-scripts" aria-hidden="true" tabIndex={-1} onLoad={() => came(page)} style={{ transform: `scale(${size / 1080})` }} />)}
      {song && <audio ref={audio} src={song} preload="auto" loop={under} />}
      {underVoice(panel) && <audio ref={speech} preload="auto" />}
      {lost && <p className="rk-lost">A clip could not be played here. Your changes can still be saved.</p>}
    </div>
  )
})

// ── One picture of a clip ────────────────────────────────────────────────────

let line: Promise<unknown> = Promise.resolve(), reader: HTMLVideoElement | null = null
/** Pictures taken one after another by one hidden player: a phone would not take thirty */
function take(url: string, ms: number, onto: HTMLCanvasElement, wanted: () => boolean, x: number) {
  line = line.then(() => !wanted() ? undefined : new Promise<void>(done => {
    const v = reader ??= Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' }), end = () => { clearTimeout(timer); v.onseeked = v.onerror = v.onloadedmetadata = null; done() }, timer = setTimeout(end, 6000)
    v.onerror = end
    v.onseeked = () => { const c = onto.getContext('2d'), w = v.videoWidth, h = v.videoHeight, r = Math.min(w, h * onto.width / onto.height), left = Math.max(0, Math.min(w - r, x * w - r / 2)); if (c && w) { c.drawImage(v, left, (h - r * onto.height / onto.width) / 2, r, r * onto.height / onto.width, 0, 0, onto.width, onto.height); onto.dataset.ready = '1' } end() }
    if (v.dataset.url !== url) { v.dataset.url = url; v.src = url }
    v.currentTime = ms / 1000
  }))
}
export function Thumb({ url, picture, ms, x, wide }: { /** For a long shot on the timeline: more of the picture's width */ wide?: boolean; url: string | null | undefined; /** One the worker took */ picture?: string | null; ms: number; x: number }) {
  const el = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (picture || !url || !el.current) return
    let on = true
    const see = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { see.disconnect(); if (el.current) take(url, ms, el.current, () => on, x) } }); see.observe(el.current)
    return () => { on = false; see.disconnect() }
  }, [url, picture, ms, x, wide])
  // eslint-disable-next-line @next/next/no-img-element
  return picture ? <img src={picture} alt="" draggable={false} loading="lazy" /> : <canvas key={wide ? 'w' : 'u'} ref={el} width={wide ? 288 : 108} height={wide ? 162 : 192} aria-hidden="true" />
}
