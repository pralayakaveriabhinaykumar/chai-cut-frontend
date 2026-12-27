'use client'
/**
 * Words (Simple Pro mode, spec 008 stage 3): every caption line of a Pro edit, in time order. Click a line to go
 * there; type to fix it — its timing stays (modules/editor/proWords.ts). The line playing now is lit.
 */
import { memo, useEffect, useRef, useState } from 'react'
import { lineAt, type CaptionLine } from '@/modules/editor/proWords'

export type WordsFocus = { overlayId: string; phrase: number; n: number } | null

const keyOf = (l: { overlayId: string; phrase: number }) => `${l.overlayId}:${l.phrase}`
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

export function WordsPanel({ lines, nowMs, focus, onSeek, onText }: {
  lines: CaptionLine[]
  nowMs: number
  /** A line to put the cursor in (a caption clicked on the video); `n` changes on every click */
  focus: WordsFocus
  onSeek: (ms: number) => void
  onText: (line: CaptionLine, text: string) => void
}) {
  const list = useRef<HTMLOListElement>(null)
  const now = lineAt(lines, nowMs)
  const nowKey = now ? keyOf(now) : null
  // (the line playing stays in view — not while one is being typed in)
  useEffect(() => {
    if (!nowKey || list.current?.contains(document.activeElement)) return
    list.current?.querySelector<HTMLElement>(`[data-line="${nowKey}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [nowKey])
  useEffect(() => {
    if (!focus) return
    // (after the click that asked for it is done: a press on the video would take the focus back to the page)
    const t = setTimeout(() => {
      const input = list.current?.querySelector<HTMLInputElement>(`[data-line="${keyOf(focus)}"] input`)
      input?.scrollIntoView({ block: 'center' })
      input?.focus()
    }, 0)
    return () => clearTimeout(t)
  }, [focus])

  if (!lines.length) {
    return <p data-words-panel className="p-4 text-sm" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>This video has no captions to change.</p>
  }
  return (
    <div data-words-panel className="flex flex-col min-h-0">
      <p className="px-4 pt-3 pb-2 text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>
        Click a line to go there, then type. You can also click a caption on the video.
      </p>
      <ol ref={list} className="flex flex-col gap-1 px-2 pb-4">
        {lines.map(l => (
          <Line key={keyOf(l)} line={l} lit={keyOf(l) === nowKey} inside={nowMs >= l.startMs && nowMs < l.endMs} onSeek={onSeek} onText={onText} />
        ))}
      </ol>
    </div>
  )
}

const Line = memo(function Line({ line, lit, inside, onSeek, onText }: {
  line: CaptionLine; lit: boolean; inside: boolean
  onSeek: (ms: number) => void; onText: (line: CaptionLine, text: string) => void
}) {
  // (what is typed is shown as typed — a space at the end, a line emptied — while the saved words drop the spaces)
  const [draft, setDraft] = useState<string | null>(null)
  const go = () => onSeek(line.fullMs)
  return (
    <li data-line={keyOf(line)} data-lit={lit || undefined}
      className="flex items-center gap-2 rounded-md px-2 py-1.5"
      style={{ background: lit ? 'rgb(200 255 0 / 0.12)' : 'transparent', border: `1px solid ${lit ? 'rgb(200 255 0 / 0.45)' : 'transparent'}` }}>
      <button type="button" onClick={go} aria-label={`Go to ${clock(line.startMs)}`}
        className="shrink-0 w-10 text-left text-[11px] tabular-nums hover:underline" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>
        {clock(line.startMs)}
      </button>
      <input aria-label={`Caption at ${clock(line.startMs)}`} maxLength={200}
        className="flex-1 min-w-0 rounded-md px-2 py-1 text-sm"
        style={{ background: 'rgb(var(--ed-fg) / 0.06)', color: 'rgb(var(--ed-fg))', border: '1px solid rgb(var(--ed-fg) / 0.12)' }}
        value={draft ?? line.text}
        onFocus={() => { if (!inside) go() }}
        onChange={e => { setDraft(e.target.value); onText(line, e.target.value) }}
        onBlur={() => setDraft(null)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur() }} />
    </li>
  )
})
