'use client'
import { useEffect, useRef, useState } from 'react'
import { Pause, Play, Volume2, VolumeX } from 'lucide-react'
import type { ReadyPlace, ReadyTemplate } from '@/server/dev/readyTemplates'
import { clock } from './plan'
import { spotOf, type Spot } from './spots'

export const API = '/api/dev/ready-templates'
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** A template on the page of all: it plays without sound; still for people who ask their computer for less movement */
export function Cover({ id }: { id: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => { if (!calm()) ref.current?.play().catch(() => {}) }, [])
  return <video ref={ref} src={`${API}/preview/${id}/preview.mp4`} poster={`${API}/preview/${id}/poster.jpg`} muted loop playsInline preload="metadata" aria-hidden="true" />
}

/** The template with its sound (a file of its own, kept in step). spot: go to that moment and frame that place */
export function Preview({ tpl, spot, small }: { tpl: ReadyTemplate; spot?: Spot | null; small?: boolean }) {
  const video = useRef<HTMLVideoElement>(null), audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false), [sound, setSound] = useState(false), [silent, setSilent] = useState(false)
  const [at, setAt] = useState(0), [framed, setFramed] = useState(false)

  useEffect(() => { if (!calm()) video.current?.play().catch(() => {}) }, [])
  useEffect(() => {
    const v = video.current
    if (!v) return
    if (!spot) return setFramed(false)
    v.pause(); v.currentTime = spot.at; setFramed(!!spot.box)
  }, [spot])

  const follow = (on = sound) => {
    const v = video.current, a = audio.current
    if (!v || !a) return
    if (!on || v.paused || v.currentTime >= a.duration) return a.pause()
    if (Math.abs(a.currentTime - v.currentTime) > 0.18) a.currentTime = v.currentTime
    if (a.paused) a.play().catch(() => {})
  }
  const toggle = () => { const v = video.current; if (!v) return; setFramed(false); if (v.paused) v.play().catch(() => {}); else v.pause() }
  const hear = () => { const on = !sound; setSound(on); if (on && video.current?.paused) toggle(); follow(on) }
  const box = framed ? spot?.box : null

  return (
    <div className={`rt-player${small ? ' is-small' : ''}`}>
      <div className="rt-pic">
        <video ref={video} src={`${API}/preview/${tpl.id}/preview.mp4`} poster={`${API}/preview/${tpl.id}/poster.jpg`} muted loop playsInline preload="auto" aria-label={`${tpl.name}, the template`}
          onPlay={() => { setPlaying(true); follow() }} onPause={() => { setPlaying(false); follow() }} onTimeUpdate={e => { setAt(e.currentTarget.currentTime); follow() }} onSeeked={e => { setAt(e.currentTarget.currentTime); follow() }} />
        {box && <div className="rt-spot" style={{ left: `${box[0]}%`, top: `${box[1]}%`, width: `${box[2]}%`, height: `${box[3]}%`, borderRadius: box[2] === 100 ? 16 : 10 }} />}
      </div>
      <audio ref={audio} src={`${API}/preview/${tpl.id}/sound.m4a`} preload="auto" onError={() => setSilent(true)} />
      <div className="rt-ctl">
        <button type="button" className="rt-icon" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}</button>
        <input type="range" min={0} max={tpl.seconds} step={0.05} value={at} aria-label="Move through the preview" aria-valuetext={clock(at)} onChange={e => { setFramed(false); if (video.current) video.current.currentTime = Number(e.target.value) }} />
        <output>{clock(at)} / {clock(Math.ceil(tpl.seconds))}</output>
        {!silent && <button type="button" className="rt-icon" onClick={hear} aria-label={sound ? 'Turn sound off' : 'Turn sound on'}>{sound ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}</button>}
      </div>
      {small && <p className="rt-note">This shows the template. You see your own video after it is made.</p>}
    </div>
  )
}

/** A small picture of every place, taken from the preview itself, so a new template needs no files of its own */
export function useThumbs(template: string, places: ReadyPlace[]): Record<string, string> {
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  useEffect(() => {
    let off = false
    const v = document.createElement('video'), canvas = document.createElement('canvas'), done: Record<number, string> = {}
    const wait = (event: string) => new Promise<void>((ok, no) => { v.addEventListener(event, () => ok(), { once: true }); v.addEventListener('error', () => no(new Error('preview')), { once: true }) })
    const run = async () => {
      const ready = wait('loadeddata')
      v.muted = true; v.preload = 'auto'; v.src = `${API}/preview/${template}/preview.mp4`
      await ready
      canvas.width = 270; canvas.height = 480
      for (const p of places) {
        const { at } = spotOf(template, p)
        if (off || p.kind === 'logo') continue
        if (!done[at]) {
          const there = wait('seeked'); v.currentTime = at; await there
          canvas.getContext('2d')?.drawImage(v, 0, 0, 270, 480)
          done[at] = canvas.toDataURL('image/jpeg', 0.8)
        }
        if (!off) setThumbs(t => ({ ...t, [p.id]: done[at] }))
      }
    }
    run().catch(() => {})   // (no thumbnails: the places still have their names and times)
    return () => { off = true; v.removeAttribute('src'); v.load() }
  }, [template, places])
  return thumbs
}
