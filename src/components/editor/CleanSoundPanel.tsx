'use client'

import { useEffect } from 'react'
import { reachesPast, STEPS, STRENGTHS, type CleanSoundView } from '@/lib/shared/cleanSound'
import type { Listen } from '@/modules/editor/cleanSoundPlay'
import type { EnhanceChoice } from '@/modules/editor/enhance'
import { EnhancePanel } from './EnhancePanel'

/**
 * The Clean sound tool, on the panel every enhancement shares: what was heard in this clip and what is suggested for it, every step it
 * has, and a before and after at the same loudness.
 */
const STEP: Record<string, string> = { listening: 'Listening to the clip…', cleaning: 'Cleaning the voice…', levelling: 'Setting the level…' }

export function CleanSoundPanel({ clipId, view, clip, running, busy, error, listen, playing, muted, onMeasure, onStart, onStop, onGo, onListen }: {
  clipId: string
  view: CleanSoundView
  clip: { start_ms: number; end_ms: number }
  running: boolean
  busy: boolean
  error: string | null
  listen: Listen
  playing: boolean
  /** The clip's own sound is off, so neither can be heard */
  muted: boolean
  onMeasure: () => void
  onStart: (choice: EnhanceChoice) => void
  onStop: () => void
  onGo: (at: number) => void
  onListen: (l: Listen) => void
}) {
  const { run, sound, measure: m } = view
  // (each time it is opened: the server listens again only when the clip was cut anew)
  useEffect(() => { onMeasure() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const steps = m?.status === 'done' ? STEPS.flatMap(s => { const h = m.steps.find(x => x.id === s.id); return h ? [{ ...s, suggested: h.suggested, why: h.why }] : [] }) : null
  // (a press that changed nothing, and it was not paid for: with a cleaned sound on, it must not read as if that were gone)
  const nothing = run?.status !== 'done' || run.changed !== false ? [] : [
    ...(sound ? ['Your last change did nothing: there was nothing here for it to fix. The cleaning you made before is still on.'] : run.said),
    ...(view.price ? ['No credits were used.'] : []),
  ]
  const soft = 'rgb(var(--ed-fg) / 0.6)'
  const pick = (on: boolean) => ({ background: `rgb(var(--ed-fg) / ${on ? 0.14 : 0.06})`, color: 'var(--ed-text)', boxShadow: `inset 0 0 0 1px rgb(var(--ed-fg) / ${on ? 0.3 : 0.1})` })
  return (
    <div data-clean-sound={running ? 'running' : sound ? 'on' : view.trail.length ? 'off' : run?.status ?? 'none'}>
      <EnhancePanel id={`sound:${clipId}`} action="Clean sound" steps={steps} measuring="Listening to this clip…"
        measureError={m?.status === 'failed' ? m.error : m ? null : error} onMeasure={onMeasure} nothing={m?.nothing ?? ''}
        strengths={STRENGTHS} suggestedStrength={m?.strength ?? 'normal'} risk="It can change the feel and the sound."
        now={sound} again={sound && reachesPast(sound, clip) ? 'The clip is longer now. The new part still has its original sound: press again to clean it too.' : null}
        price={view.price} busy={busy} working={running ? (run?.status === 'queued' ? 'Waiting for its turn…' : STEP[run?.step ?? ''] ?? 'Working…') : null} onStop={onStop}
        error={m ? error ?? (run?.status === 'failed' ? run.error : null) : null} said={nothing}
        onApply={onStart} made={c => view.kept.some(k => k.strength === c.strength && k.steps.length === c.steps.length && k.steps.every(s => c.steps.includes(s)) && !reachesPast(k, clip))}
        trail={{ at: view.at, names: view.trail.map(v => v.said.join(', ')) }} onGo={onGo} original="Back to the original sound">
        <div role="radiogroup" aria-label="Listen" className="grid grid-cols-2 gap-1.5">
          {([['before', 'Hear before'], ['after', 'Hear after']] as const).map(([id, name]) => {
            const on = playing && (listen ?? 'after') === id
            return <button key={id} type="button" role="radio" aria-checked={on} onClick={() => onListen(id)} className="h-9 rounded-lg text-[12.5px] font-semibold transition-colors" style={pick(on)}>{name}</button>
          })}
        </div>
        <p className="-mt-1 text-xs" style={{ color: soft }}>{muted ? 'The clip’s own sound is muted (Music). Turn it on to hear this.' : 'Both play at the same loudness, so you hear the cleaning, not the volume.'}</p>
      </EnhancePanel>
    </div>
  )
}
