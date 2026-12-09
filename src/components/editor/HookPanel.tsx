'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Spinner } from '@/components/ui/spinner'

// ── The Hook tool (hook plan 7.1–7.3, desktop editor only) ────────────────────────────────────────────
// "Make hook" asks the server (server/services/hooks.ts) to find the clip's best few seconds; the worker
// makes them into a short video of its own. Once ready, the editor puts it first in the clip (EditorShell
// useHook: an inserted video at 0, joined by the transition the engine picked). It is an ordinary inserted
// video from then on: trimmed, moved or deleted on the timeline like any other.

export interface HookItem {
  id: string
  kind: 'make' | 'another' | 'restyle'
  status: 'queued' | 'running' | 'ready' | 'none' | 'failed'
  progress: number
  user_message: string | null
  mood: string | null
  style: string | null
  hook_video_id: string | null
  duration_ms: number | null
  url: string | null
  transition: { kind: string; ms: number } | null
  choices_left: number
}

interface HooksState { enabled: boolean; hooks: HookItem[]; prices: { make: number; redo: number } }

/** The looks a hook can be changed to, in words (the engine's moods) */
const STYLES: Array<{ mood: string; name: string }> = [
  { mood: 'shocking', name: 'Shocking' }, { mood: 'funny', name: 'Funny' }, { mood: 'emotional', name: 'Emotional' },
  { mood: 'heated', name: 'Heated' }, { mood: 'advice', name: 'Advice' }, { mood: 'story', name: 'Story' },
]
const styleName = (mood: string | null) => STYLES.find(s => s.mood === mood)?.name ?? 'Hook'

const fg = (a: number) => `rgb(var(--ed-fg) / ${a})`
const making = (h: HookItem | undefined) => !!h && (h.status === 'queued' || h.status === 'running')

export function HookPanel({ clipId, clipMs, inClipVideoId, balance, confirm, onCreditsChanged, onReady, onUse, onRemove }: {
  clipId: string
  /** The clip's own length (the engine needs 15 s) */
  clipMs: number
  /** The hook video at the start of the clip now, if any */
  inClipVideoId: string | null
  balance: number | null
  confirm: (o: { title: string; body: string; confirmLabel: string; cancelLabel: string; tone: 'warning' }, go: () => void) => void
  onCreditsChanged: () => void
  /** Every hook that is ready (so the editor can play them) */
  onReady: (hooks: HookItem[]) => void
  /** Put this hook first in the clip (in place of the one there) */
  onUse: (hook: HookItem) => void
  onRemove: () => void
}) {
  const [state, setState] = useState<HooksState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // A hook the user asked for here: put in the clip by itself when it's ready
  const waitingRef = useRef(false)
  const url = `/api/clips/${clipId}/hook`

  // (the editor's handlers are new on each of its redraws: read through a ref, so loading doesn't start again)
  const on = useRef({ onReady, onUse, onCreditsChanged })
  on.current = { onReady, onUse, onCreditsChanged }
  const take = useCallback((s: HooksState) => {
    setState(s)
    on.current.onReady(s.hooks.filter(h => h.status === 'ready' && h.hook_video_id && h.url))
    const latest = s.hooks[0]
    if (waitingRef.current && latest && !making(latest)) {
      waitingRef.current = false
      on.current.onCreditsChanged()
      if (latest.status === 'ready') on.current.onUse(latest)
    }
  }, [])

  const load = useCallback(async () => {
    const res = await fetch(url).catch(() => null)
    const data = await res?.json().catch(() => null)
    if (!res?.ok) { setError(data?.error ?? 'Hooks could not be loaded.'); return }
    setError(null)
    take(data)
  }, [url, take])

  useEffect(() => { void load() }, [load])
  // While one is being made: asked again every 3 s
  const latest = state?.hooks[0]
  const isMaking = making(latest)
  useEffect(() => {
    if (!isMaking) return
    waitingRef.current = true
    const t = setInterval(() => { void load() }, 3000)
    return () => clearInterval(t)
  }, [isMaking, load])

  async function ask(path: string, body: Record<string, unknown>, price: number, what: string, pay = false) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, pay }) })
      const data = await res.json().catch(() => ({}))
      if (res.status === 402 && data.code === 'hook_cost') {
        confirm({
          title: `${what} for ${data.credits ?? price} credit${(data.credits ?? price) === 1 ? '' : 's'}?`,
          body: `You only pay if a hook is made. If we can't find a strong moment, your credits are given back.${balance != null ? ` You have ${balance} credits.` : ''}`,
          confirmLabel: 'Continue', cancelLabel: 'Not now', tone: 'warning',
        }, () => { void ask(path, body, price, what, true) })
        return
      }
      if (!res.ok) { setError(data.error ?? 'Something went wrong. Try again.'); return }
      waitingRef.current = true
      onCreditsChanged()
      take(data)
    } catch {
      setError('No connection. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!state) {
    return <div className="p-4 flex items-center gap-2 text-[12px]" style={{ color: fg(0.55) }}>{error ?? <><Spinner size={14} /> Loading…</>}</div>
  }
  const prices = state.prices
  const ready = state.hooks.filter(h => h.status === 'ready' && h.url)
  const current = ready.find(h => h.hook_video_id === inClipVideoId) ?? null
  const shown = current ?? ready[0] ?? null
  const tooShort = clipMs < 15_000
  const lastNone = latest && (latest.status === 'none' || latest.status === 'failed') ? latest : null

  const mainBtn = 'w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-[13px] font-semibold transition-opacity disabled:opacity-50'
  const quietBtn = 'flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-[12px] font-semibold transition-colors disabled:opacity-50'

  return (
    <div className="p-4 flex flex-col gap-4">
      <p className="text-[12px] leading-snug" style={{ color: fg(0.55) }}>
        Puts the most gripping few seconds of this clip at the very start, so people stop scrolling.
      </p>

      {isMaking && latest && (
        <div className="flex flex-col gap-2 p-3 rounded-xl" style={{ background: fg(0.04), border: `1px solid ${fg(0.1)}` }} aria-live="polite">
          <div className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ed-text)' }}>
            <Spinner size={14} />
            {latest.kind === 'make' ? 'Finding the best moment…' : latest.kind === 'another' ? 'Making another hook…' : 'Changing the style…'}
            <span className="ml-auto tabular-nums text-[12px]" style={{ color: fg(0.55) }}>{Math.max(1, latest.progress)}%</span>
          </div>
          <div className="h-1 rounded-full overflow-hidden" style={{ background: fg(0.1) }}>
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(3, latest.progress)}%`, background: 'var(--accent)' }} />
          </div>
          <p className="text-[11px]" style={{ color: fg(0.45) }}>This takes a few minutes. You can keep editing.</p>
        </div>
      )}

      {!isMaking && lastNone && (
        <div className="p-3 rounded-xl text-[12px] leading-snug" style={{ background: fg(0.04), border: `1px solid ${fg(0.1)}`, color: fg(0.75) }} role="status">
          {lastNone.user_message ?? 'No hook this time.'} {lastNone.status === 'none' || lastNone.status === 'failed' ? 'No credits were used.' : ''}
        </div>
      )}

      {shown && !isMaking && (
        <div className="flex flex-col gap-3">
          <div className="flex gap-3 items-start">
            <video key={shown.id} src={shown.url!} muted playsInline loop autoPlay className="shrink-0 rounded-lg object-cover"
              style={{ width: 72, aspectRatio: '9 / 16', background: '#000' }} aria-label="The hook" />
            <div className="min-w-0 flex flex-col gap-1">
              <span className="text-[13px] font-semibold" style={{ color: 'var(--ed-text)' }}>{styleName(shown.mood)} hook</span>
              <span className="text-[11px]" style={{ color: fg(0.5) }}>
                {shown.duration_ms ? `${(shown.duration_ms / 1000).toFixed(1)} s` : ''}{current ? ' · at the start of your clip' : ' · not in your clip'}
              </span>
              {current
                ? <button type="button" onClick={onRemove} className="self-start mt-1 text-[12px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.7) }}>Remove from clip</button>
                : <button type="button" onClick={() => onUse(shown)} className="self-start mt-1 text-[12px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.85) }}>Put in clip</button>}
            </div>
          </div>

          <div className="flex gap-2">
            <button type="button" disabled={busy || shown.choices_left < 1} className={quietBtn} style={{ color: fg(0.85), border: `1px solid ${fg(0.14)}` }}
              title={shown.choices_left < 1 ? 'There are no other strong moments in this clip' : undefined}
              onClick={() => void ask('/another', {}, prices.redo, 'Try another hook')}>
              Try another <span style={{ color: fg(0.5) }}>· {prices.redo}</span>
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: fg(0.45) }}>Change style · {prices.redo} credit</span>
            <div className="grid grid-cols-3 gap-1.5">
              {STYLES.map(s => {
                const on = s.mood === shown.mood
                return (
                  <button key={s.mood} type="button" disabled={busy || on} aria-pressed={on}
                    onClick={() => void ask('/restyle', { mood: s.mood }, prices.redo, `Change the hook to ${s.name}`)}
                    className="px-2 py-1.5 rounded-md text-[12px] font-semibold transition-colors disabled:cursor-default"
                    style={on ? { color: 'var(--ed-text)', background: fg(0.12) } : { color: fg(0.7), border: `1px solid ${fg(0.12)}` }}>
                    {s.name}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {!shown && !isMaking && (
        <button type="button" disabled={busy || tooShort} className={mainBtn} style={{ background: 'var(--accent)', color: '#0b0b0b' }}
          onClick={() => void ask('', {}, prices.make, 'Make a hook')}>
          {busy && <Spinner size={14} />} Make hook <span style={{ opacity: 0.7 }}>· {prices.make} credits</span>
        </button>
      )}
      {tooShort && !shown && <p className="text-[11px]" style={{ color: fg(0.5) }}>The clip needs to be at least 15 seconds long for a hook.</p>}
      {error && <p className="text-[12px]" role="alert" style={{ color: '#f87171' }}>{error}</p>}
    </div>
  )
}
