'use client'

import { useState } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { STRENGTHS, type CleanSoundView, type CleanStrength } from '@/lib/shared/cleanSound'
import type { Listen } from '@/modules/editor/cleanSoundPlay'

/**
 * The Clean sound tool: one press measures the clip's sound and does only what it needs. It says what was done, lets the creator hear
 * before and after at the same loudness, and Undo plays the untouched original again (Cleanup's shape: detect, apply, restore).
 */
const STEP: Record<string, string> = { listening: 'Listening to the clip…', cleaning: 'Cleaning the voice…', levelling: 'Setting the level…' }

export function CleanSoundPanel({ view, running, busy, error, listen, playing, muted, longer, onStart, onStop, onUse, onListen }: {
  view: CleanSoundView
  running: boolean
  busy: boolean
  error: string | null
  listen: Listen
  playing: boolean
  /** The clip's own sound is off, so neither can be heard */
  muted: boolean
  /** The clip was made longer than what was cleaned */
  longer: boolean
  onStart: (strength: CleanStrength, voiceOnly: boolean) => void
  onStop: () => void
  onUse: (on: boolean) => void
  onListen: (l: Listen) => void
}) {
  const { run, sound } = view
  const [strength, setStrength] = useState<CleanStrength>(sound?.strength ?? run?.strength ?? 'normal')
  const [voiceOnly, setVoiceOnly] = useState(sound?.voice_only ?? false)
  const soft = 'rgb(var(--ed-fg) / 0.6)'
  const quiet = { background: 'rgb(var(--ed-fg) / 0.06)', color: 'var(--ed-text)', boxShadow: 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.1)' }
  const picked = { background: 'rgb(var(--ed-fg) / 0.14)', color: 'var(--ed-text)', boxShadow: 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.3)' }
  const same = !!sound && sound.strength === strength && sound.voice_only === voiceOnly && !longer
  const said = sound ? sound.said : run?.status === 'done' && run.changed === false ? run.said : []

  return (
    <div className="flex flex-col gap-3 p-4 min-h-0" data-clean-sound={running ? 'running' : sound ? (sound.on ? 'on' : 'off') : run?.status ?? 'none'}>
      <p className="text-xs leading-relaxed" style={{ color: soft }}>
        Takes out fan, AC and street noise, hum and echo, softens sharp sounds, and evens the voices. Music and laughter stay.
      </p>

      <div role="radiogroup" aria-label="Strength" className="grid grid-cols-3 gap-1.5">
        {STRENGTHS.map(s => (
          <button key={s.id} type="button" role="radio" aria-checked={strength === s.id} disabled={running} onClick={() => setStrength(s.id)}
            className="h-9 rounded-lg text-[12.5px] font-semibold transition-colors disabled:opacity-60" style={strength === s.id ? picked : quiet}>{s.name}</button>
        ))}
      </div>
      <p className="-mt-1.5 text-[11.5px]" style={{ color: soft }}>{STRENGTHS.find(s => s.id === strength)!.says}</p>
      <label className="flex items-start gap-2 cursor-pointer text-xs" style={{ color: 'var(--ed-text)' }}>
        <input type="checkbox" checked={voiceOnly} disabled={running} onChange={e => setVoiceOnly(e.target.checked)} className="mt-0.5 accent-purple-500" />
        <span>Voice only<span className="block text-[11.5px]" style={{ color: soft }}>Also takes out music, laughter and everything else behind the voice. If the music is loud, some words may sound thin: listen before you keep it.</span></span>
      </label>

      <button type="button" disabled={busy || running || same} onClick={() => onStart(strength, voiceOnly)}
        className="h-10 flex items-center justify-center gap-2 rounded-lg text-[13px] font-bold transition-colors disabled:opacity-60"
        style={same ? quiet : { background: '#c8ff00', color: '#000' }}>
        {running && <Spinner />}
        {running ? 'Cleaning…' : same ? 'Cleaned' : sound ? 'Clean again' : 'Clean sound'}
      </button>
      {running && (
        <div className="-mt-1 flex items-center gap-2">
          <p role="status" className="flex-1 text-[11.5px]" style={{ color: 'var(--ed-accent-text)' }}>{run?.status === 'queued' ? 'Waiting for its turn…' : STEP[run?.step ?? ''] ?? 'Working…'} You can go on editing.</p>
          <button type="button" onClick={onStop} className="shrink-0 h-7 px-2.5 rounded-md text-[11.5px] font-semibold" style={quiet}>Stop</button>
        </div>
      )}
      {(error || (!running && run?.status === 'failed')) && <p role="alert" className="-mt-1 text-[11.5px]" style={{ color: '#f87171' }}>{error ?? run?.error}</p>}

      {!running && said.length > 0 && (
        <div className="flex flex-col gap-2.5 p-3 rounded-xl" style={{ background: 'rgb(var(--ed-fg) / 0.04)', boxShadow: 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.08)' }}>
          <ul role="status" className="flex flex-col gap-1 text-[12.5px]" style={{ color: 'var(--ed-text)', opacity: sound && !sound.on ? 0.55 : 1 }}>
            {said.map(s => <li key={s}>{sound ? `✓ ${s}` : s}</li>)}
          </ul>
          {sound?.on && (
            <>
              <div role="radiogroup" aria-label="Listen" className="grid grid-cols-2 gap-1.5">
                {([['before', 'Hear before'], ['after', 'Hear after']] as const).map(([id, name]) => {
                  const on = playing && (listen ?? 'after') === id
                  return <button key={id} type="button" role="radio" aria-checked={on} onClick={() => onListen(id)} className="h-9 rounded-lg text-[12.5px] font-semibold transition-colors" style={on ? picked : quiet}>{name}</button>
                })}
              </div>
              <p className="-mt-1 text-[11.5px]" style={{ color: soft }}>{muted ? 'The clip’s own sound is muted (Music). Turn it on to hear this.' : 'Both play at the same loudness, so you hear the cleaning, not the volume.'}</p>
            </>
          )}
          {sound && longer && <p className="text-[11.5px]" style={{ color: '#fbbf24' }}>The clip is longer now. The new part still has its original sound: press Clean again.</p>}
          {sound && (
            <button type="button" disabled={busy} onClick={() => onUse(!sound.on)} className="h-9 rounded-lg text-[12.5px] font-semibold transition-colors disabled:opacity-60" style={quiet}>
              {sound.on ? 'Undo: use the original sound' : 'Use the cleaned sound'}
            </button>
          )}
          {sound && !sound.on && <p className="-mt-1 text-[11.5px]" style={{ color: soft }}>Your original sound is playing, exactly as recorded.</p>}
        </div>
      )}
    </div>
  )
}
