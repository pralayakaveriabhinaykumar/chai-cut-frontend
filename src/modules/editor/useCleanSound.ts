'use client'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { CleanSoundView, CleanStrength } from '@/lib/shared/cleanSound'
import { playCleaned, type Listen, type Playing } from './cleanSoundPlay'

const POLL_MS = 1500

/**
 * The editor's Clean sound: presses the button, follows the job, and plays the cleaned sound in place of the clip's own — on the
 * main video and on the detached sound bars (`bars`: they play the video's file too). `initial` null: the feature is off, and
 * nothing here runs.
 */
export function useCleanSound(o: {
  clipId: string; initial: CleanSoundView | null; videoRef: RefObject<HTMLVideoElement | null>
  bars: () => HTMLMediaElement[]; barsKey: string
  range: () => { start_ms: number; end_ms: number }
}) {
  const [view, setView] = useState(o.initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [listen, setListen] = useState<Listen>(null)
  const url = `/api/clips/${o.clipId}/clean-sound`
  const ask = useCallback(async (init?: RequestInit) => {
    setError(null)
    setBusy(true)
    try {
      const res = await fetch(url, init && { headers: { 'Content-Type': 'application/json' }, ...init })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error ?? 'That did not work. Try again.')
      setView(d)
    } catch (e) { setError(e instanceof Error ? e.message : 'That did not work. Try again.') } finally { setBusy(false) }
  }, [url])
  const running = view?.run?.status === 'queued' || view?.run?.status === 'running'
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => { fetch(url).then(r => (r.ok ? r.json() : null)).then(d => { if (d) setView(d) }).catch(() => {}) }, POLL_MS)
    return () => clearInterval(t)
  }, [running, url])

  const sound = view?.sound ?? null
  const playing = useRef<Playing[]>([])
  const { videoRef, bars, barsKey } = o
  const barsRef = useRef(bars)
  barsRef.current = bars
  const id = sound?.on ? sound.id : null, link = sound?.on ? sound.url : null
  useEffect(() => {
    if (!sound || !id || !link || !videoRef.current) return
    const file = { url: link, start_ms: sound.start_ms, end_ms: sound.end_ms, before_lufs: sound.before_lufs, after_lufs: sound.after_lufs }
    playing.current = [videoRef.current, ...barsRef.current()].map(el => playCleaned(el, file))
    return () => { for (const p of playing.current) p.stop(); playing.current = [] }
    // (a fresh link to the same file changes nothing)
  }, [id, barsKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { for (const p of playing.current) p.listen(listen) }, [listen, id, barsKey])

  return {
    view, error, busy, running, listen, setListen,
    start: (strength: CleanStrength, voice_only: boolean) => { setListen(null); return ask({ method: 'POST', body: JSON.stringify({ ...o.range(), strength, voice_only }) }) },
    stop: () => ask({ method: 'DELETE' }),
    use: (on: boolean) => { setListen(null); return ask({ method: 'PATCH', body: JSON.stringify({ on }) }) },
  }
}
