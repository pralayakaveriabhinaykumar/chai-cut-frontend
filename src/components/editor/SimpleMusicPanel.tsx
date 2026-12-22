'use client'
/**
 * Music in Simple Pro mode (spec 008 stage 6): the song under the video — louder / quieter, off, or another song from
 * the library — and the short sound effects at the graphics, all together: louder / quieter or off.
 */
import { useState } from 'react'
import { levelOf, volumeOf } from '@/modules/editor/proSimple'
import type { SoundItem } from '@/modules/editor/soundCatalog'
import { SoundLibrary } from './SoundLibrary'

export type SimpleSong = { id: string; name: string; volume: number; muted: boolean }
export type SimpleSound = { id: string; name: string; start_ms: number; volume: number; muted: boolean }

const muted = (a: number) => `rgb(var(--ed-fg) / ${a})`

export function SimpleMusicPanel({ song, sounds, onSongLevel, onSongOn, onSong, onSoundsLevel, onSoundsOn, onListen }: {
  song: SimpleSong | null
  sounds: SimpleSound[]
  onSongLevel: (volume: number) => void
  onSongOn: (on: boolean) => void
  /** Another song from the library in its place (or the first song, from the start) */
  onSong: (item: SoundItem) => Promise<void>
  /** The sounds' volumes kept in proportion: the loudest one at `volume` */
  onSoundsLevel: (volume: number) => void
  onSoundsOn: (on: boolean) => void
  onListen?: () => void
}) {
  const [picking, setPicking] = useState(false)
  if (picking) return (
    <div className="flex flex-col min-h-0" data-music-panel data-song-picker>
      <button type="button" onClick={() => setPicking(false)} data-music-back className="self-start mx-4 mt-3 text-xs font-medium hover:underline" style={{ color: muted(0.7) }}>
        ← Music
      </button>
      <p className="mx-4 mt-2 text-xs" style={{ color: muted(0.55) }}>Press play to listen. The one you pick plays under your whole video, at the same level.</p>
      <SoundLibrary only="music" useLabel={song ? 'Use this song' : 'Add this song'} onListen={onListen}
        onAdd={async item => { await onSong(item); setPicking(false) }} />
    </div>
  )
  const soundsOn = sounds.some(s => !s.muted)
  const loudest = sounds.reduce((m, s) => Math.max(m, s.volume), 0)
  return (
    <div className="flex flex-col gap-5 p-4" data-music-panel>
      <section className="flex flex-col gap-3" data-song>
        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>Music</p>
            <p className="text-xs truncate" data-song-name style={{ color: muted(0.55) }}>{song ? song.name : 'No music'}</p>
          </div>
          {song && <Switch on={!song.muted} label="Music" onChange={onSongOn} />}
        </div>
        {song && !song.muted && <Level label="Music volume" volume={song.volume} onChange={onSongLevel} />}
        <button type="button" onClick={() => setPicking(true)} data-song-change className="self-start rounded-md px-3 py-1.5 text-xs font-medium"
          style={{ border: `1px solid ${muted(0.15)}`, color: 'rgb(var(--ed-fg))' }}>{song ? 'Change the song' : 'Add a song'}</button>
      </section>
      {sounds.length > 0 && (
        <section className="flex flex-col gap-3" data-sounds>
          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>Sound effects</p>
              <p className="text-xs" style={{ color: muted(0.55) }}>{sounds.length} short sounds as the graphics come in</p>
            </div>
            <Switch on={soundsOn} label="Sound effects" onChange={onSoundsOn} />
          </div>
          {soundsOn && <Level label="Sound effects volume" volume={loudest} onChange={onSoundsLevel} />}
        </section>
      )}
    </div>
  )
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={`${label} ${on ? 'on' : 'off'}`} onClick={() => onChange(!on)}
      className="shrink-0 relative rounded-full transition-colors" style={{ width: 40, height: 22, background: on ? '#c8ff00' : muted(0.2) }}>
      <span className="absolute top-0.5 rounded-full transition-all" style={{ width: 18, height: 18, left: on ? 20 : 2, background: on ? '#000' : '#fff' }} />
    </button>
  )
}

/** A level slider that sounds even (proSimple levelOf / volumeOf): Quieter … Louder */
function Level({ label, volume, onChange }: { label: string; volume: number; onChange: (volume: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-[11px]" style={{ color: muted(0.55) }}>
      Quieter
      <input type="range" min={1} max={100} step={1} value={levelOf(volume)} aria-label={label}
        onChange={e => onChange(volumeOf(Number(e.target.value)))} className="flex-1 accent-[#c8ff00]" />
      Louder
    </label>
  )
}
