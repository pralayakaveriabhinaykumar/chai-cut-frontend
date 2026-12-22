'use client'
/**
 * The Simple Pro mode timeline (spec 008 stage 5): the whole video across the width, one row each for its words,
 * graphics, B-roll and music. Click a block → it opens in its panel; click or drag anywhere else → the playhead goes
 * there. No cutting, moving or trimming here (All tools has the full timeline).
 */
import { memo, useRef } from 'react'
import { spanPct } from '@/modules/editor/proSimple'

export type SimpleRowId = 'words' | 'graphics' | 'broll' | 'music' | 'sounds'
export type SimpleBlock = { key: string; start: number; end: number; label?: string }
export type SimpleRow = { id: SimpleRowId; label: string; blocks: SimpleBlock[] }

const ROW_H = 30
const LABEL_W = 76
const COLOURS: Record<SimpleRowId, string> = { words: '200 255 0', graphics: '96 165 250', broll: '251 146 60', music: '192 132 252', sounds: '45 212 191' }
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

export const SimpleTimeline = memo(function SimpleTimeline({ totalMs, nowMs, rows, picked, onSeek, onPick }: {
  totalMs: number
  nowMs: number
  rows: SimpleRow[]
  /** The block open in its panel: `${row}:${key}` */
  picked: string | null
  onSeek: (ms: number) => void
  onPick: (row: SimpleRowId, key: string, block: SimpleBlock) => void
}) {
  const track = useRef<HTMLDivElement>(null)
  const msAt = (clientX: number) => {
    const r = track.current?.getBoundingClientRect()
    if (!r || !r.width) return 0
    return Math.round(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * totalMs)
  }
  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-simple-block]')) return
    e.preventDefault()
    onSeek(msAt(e.clientX))
    const move = (ev: PointerEvent) => onSeek(msAt(ev.clientX))
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  const ticks: number[] = []
  const step = totalMs > 120000 ? 20000 : 10000
  for (let t = 0; t <= totalMs; t += step) ticks.push(t)
  const headPct = totalMs > 0 ? Math.min(100, (nowMs / totalMs) * 100) : 0
  return (
    <div data-simple-timeline className="flex flex-col select-none" style={{ gap: 4 }}>
      <div className="flex">
        <div style={{ width: LABEL_W }} className="shrink-0" />
        <div className="relative flex-1 h-5 cursor-pointer" onPointerDown={down}>
          {ticks.map(t => (
            <span key={t} className="absolute top-0 text-[10px] tabular-nums -translate-x-1/2" style={{ left: `${(t / totalMs) * 100}%`, color: 'rgb(var(--ed-fg) / 0.45)' }}>{clock(t)}</span>
          ))}
        </div>
      </div>
      <div className="flex">
        <div className="shrink-0 flex flex-col" style={{ width: LABEL_W, gap: 4 }}>
          {rows.map(r => (
            <span key={r.id} className="text-[11px] font-medium flex items-center" style={{ height: ROW_H, color: 'rgb(var(--ed-fg) / 0.7)' }}>{r.label}</span>
          ))}
        </div>
        <div ref={track} className="relative flex-1 flex flex-col cursor-pointer" style={{ gap: 4 }} onPointerDown={down}>
          {rows.map(r => (
            <div key={r.id} data-simple-row={r.id} className="relative rounded-md" style={{ height: ROW_H, background: 'rgb(var(--ed-fg) / 0.04)' }}>
              {r.blocks.map(b => {
                const [left, width] = spanPct(b.start, b.end, totalMs)
                const on = picked === `${r.id}:${b.key}`
                const c = COLOURS[r.id]
                return (
                  <button key={b.key} type="button" data-simple-block={`${r.id}:${b.key}`} title={b.label ? `${b.label} · ${clock(b.start)}` : clock(b.start)}
                    onClick={() => onPick(r.id, b.key, b)}
                    className="absolute top-0.5 bottom-0.5 rounded overflow-hidden text-left px-1 text-[10px] leading-none"
                    style={{ left: `${left}%`, width: `${width}%`, background: `rgb(${c} / ${on ? 0.55 : 0.22})`, border: `1px solid rgb(${c} / ${on ? 1 : 0.55})`, color: 'rgb(var(--ed-fg))' }}>
                    <span className="block truncate" style={{ lineHeight: `${ROW_H - 6}px` }}>{b.label}</span>
                  </button>
                )
              })}
            </div>
          ))}
          <div aria-hidden="true" className="absolute top-0 bottom-0 pointer-events-none" style={{ left: `calc(${headPct}% - 1px)`, width: 2, background: '#fff', boxShadow: '0 0 4px rgb(0 0 0 / 0.6)' }} />
        </div>
      </div>
    </div>
  )
})
