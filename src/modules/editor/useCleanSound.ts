'use client'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { CleanSoundView } from '@/lib/shared/cleanSound'
import type { EnhanceChoice } from './enhance'
import { playCleaned, type Listen, type Playing } from './cleanSoundPlay'
import { useSoundVersion } from './soundVersion'

const POLL_MS = 1500
const NO = 'That did not work. Try again.'

/**
 * The editor's Clean sound: has the clip listened to, presses the button, follows the job, goes back and forward through the versions,
 * and plays the cleaned sound in place of the clip's own — on the main video and on the detached sound bars (`bars`: they play the
 * video's file too). `initial` null: the feature is off, and nothing here runs.
 */
export function useCleanSound(o: {
  clipId: string; initial: CleanSoundView | null; videoRef: RefObject<HTMLVideoElement | null>
  bars: () => HTMLMediaElement[]; barsKey: string
  range: () => { start_ms: number; end_ms: number }
  /** A press ended, or was stopped: the balance may have changed */
  onEnd?: () => void
}) {
  const [view, setView] = useState(o.initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [listen, setListen] = useState<Listen>(null)
  const url = `/api/clips/${o.clipId}/clean-sound`
  // (asks go one after another, and only the last one's answer is shown: two quick steps back never end on the first)
  const asks = useRef({ n: 0, last: Promise.resolve() as Promise<unknown> })
  const shown = useRef(o.initial)
  const show = useCallback((v: CleanSoundView) => { shown.current = v; setView(v); useSoundVersion.setState({ id: v.sound?.id ?? null }) }, [])
  const ask = useCallback((init: RequestInit) => {
    const mine = ++asks.current.n
    setError(null)
    setBusy(true)
    return (asks.current.last = asks.current.last.then(async () => {
      let v: CleanSoundView | null = null, wrong: string | null = null
      try {
        const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init })
        const d = await res.json().catch(() => ({}))
        if (res.ok) v = d; else wrong = d.error ?? NO
      } catch { wrong = NO }
      if (mine !== asks.current.n) return
      setBusy(false)
      // (it did not work: the editor's undo is told again what the clip really plays)
      if (v) show(v); else { setError(wrong); if (shown.current) show(shown.current) }
    }))
  }, [url, show])

  // The editor's own undo and redo choose a version too. (Set before it starts to record: a clip opens with the sound it has)
  useLayoutEffect(() => {
    useSoundVersion.setState({ id: o.initial?.sound?.id ?? null })
    if (!o.initial) return
    return useSoundVersion.subscribe(({ id }) => {
      if (id !== (shown.current?.sound?.id ?? null)) { setListen(null); void ask({ method: 'PATCH', body: JSON.stringify({ id }) }) }
    })
  }, [ask]) // eslint-disable-line react-hooks/exhaustive-deps

  const at = view?.run?.status, heard = view?.measure?.status
  const running = at === 'queued' || at === 'running', measuring = heard === 'queued' || heard === 'running'
  useEffect(() => {
    if (!running && !measuring) return
    const t = setInterval(() => {
      const n = asks.current.n
      fetch(url).then(r => (r.ok ? r.json() : null)).then(d => { if (d && n === asks.current.n) show(d) }).catch(() => {})
    }, POLL_MS)
    return () => clearInterval(t)
  }, [running, measuring, url, show])
  const { onEnd } = o, was = useRef(running)
  useEffect(() => { if (was.current && !running) onEnd?.(); was.current = running }, [running, onEnd])

  const sound = view?.sound ?? null
  const playing = useRef<Playing[]>([])
  const { videoRef, bars, barsKey } = o
  const barsRef = useRef(bars)
  barsRef.current = bars
  const id = sound?.id ?? null
  useEffect(() => {
    if (!sound || !videoRef.current) return
    const file = { url: sound.url, start_ms: sound.start_ms, end_ms: sound.end_ms, before_lufs: sound.before_lufs, after_lufs: sound.after_lufs }
    playing.current = [videoRef.current, ...barsRef.current()].map(el => playCleaned(el, file))
    return () => { for (const p of playing.current) p.stop(); playing.current = [] }
    // (a fresh link to the same file changes nothing)
  }, [id, barsKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { for (const p of playing.current) p.listen(listen) }, [listen, id, barsKey])

  const post = (body: object) => ask({ method: 'POST', body: JSON.stringify({ ...o.range(), ...body }) })
  return {
    view, error, busy, running, listen, setListen,
    measure: () => post({ measure: true }),
    start: (c: EnhanceChoice) => { setListen(null); return post({ ...c, pay: shown.current?.price ?? undefined }) },
    stop: () => ask({ method: 'DELETE' }),
    go: (at: number) => { setListen(null); return ask({ method: 'PATCH', body: JSON.stringify({ at }) }) },
  }
}
