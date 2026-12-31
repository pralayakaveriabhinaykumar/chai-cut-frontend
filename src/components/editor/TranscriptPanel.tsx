'use client'

import { useMemo, useState, useRef } from 'react'
import { EmojiButton, insertAtCursor } from './EmojiPicker'
import type { TranscriptWord } from '@chai-cut/shared'

interface Props {
  words: TranscriptWord[]
  clipStartMs: number
  clipEndMs: number
  currentTimeMs: number
  onSeek: (ms: number) => void
  onWordChange?: (id: string, text: string) => void
  /** Captions are being made for this clip now (their words show here when ready) */
  busy?: boolean
  /** Makes the clip's captions (the price is asked first); without it, no button is shown */
  onGetCaptions?: () => void
}

interface Sentence {
  words: TranscriptWord[]
  speaker_id: string | null
}

export function TranscriptPanel({ words, clipStartMs, clipEndMs, currentTimeMs, onSeek, onWordChange, busy, onGetCaptions }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const clipped = useMemo(
    () => words.filter(w => w.start_ms >= clipStartMs && w.end_ms <= clipEndMs),
    [words, clipStartMs, clipEndMs],
  )

  const sentences = useMemo(() => groupIntoSentences(clipped), [clipped])

  function startEdit(w: TranscriptWord) {
    setEditingId(w.id)
    setEditingText(w.word)
    setTimeout(() => inputRef.current?.select(), 0)
  }

  function commitEdit() {
    if (editingId && editingText.trim()) {
      onWordChange?.(editingId, editingText.trim())
    }
    setEditingId(null)
  }

  function cancelEdit() {
    setEditingId(null)
  }

  // No words in this clip (31 Dec 2026, user): "Transcript loading…" was shown for ever on a clip whose
  // captions were never made. It says what is true: being made now, or none yet and how to get them
  if (!clipped.length) {
    if (busy) {
      return (
        <div className="p-4 text-sm" style={{ color: 'var(--text-muted)' }}>
          Making captions… the words show here when they’re ready.
        </div>
      )
    }
    return (
      <div className="flex flex-col items-start gap-3 p-4 text-sm" style={{ color: 'var(--text-muted)' }}>
        <p>No captions for this clip yet. Get captions first, then you can fix their words here.</p>
        {onGetCaptions && (
          <button type="button" onClick={onGetCaptions}
            className="rounded-lg px-3 py-1.5 text-xs font-bold"
            style={{ background: '#c8ff00', color: '#000' }}>
            Get captions
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 p-4 overflow-y-auto h-full">
      {onWordChange && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Click a word to jump to it. Double-click to fix its spelling.</p>
      )}
      {sentences.map((sent, i) => (
        <div key={i} className="flex flex-col gap-1">
          {sent.speaker_id && (
            <span className="text-xs font-medium" style={{ color: 'var(--accent)' }}>
              {sent.speaker_id}
            </span>
          )}
          <p className="text-sm leading-relaxed flex flex-wrap gap-0.5">
            {sent.words.map(w => {
              const relStart = w.start_ms - clipStartMs
              const relEnd = w.end_ms - clipStartMs
              const isActive = currentTimeMs >= relStart && currentTimeMs < relEnd

              if (editingId === w.id) {
                return (
                  <span key={w.id} className="inline-flex items-center gap-1">
                  <input
                    ref={inputRef}
                    value={editingText}
                    onChange={e => setEditingText(e.target.value)}
                    onBlur={commitEdit}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { e.preventDefault(); commitEdit() }
                      if (e.key === 'Escape') { e.preventDefault(); cancelEdit() }
                    }}
                    className="rounded px-0.5 text-sm font-medium outline-none"
                    style={{
                      background: 'rgba(200,255,0,0.18)',
                      border: '1px solid rgba(200,255,0,0.5)',
                      color: '#fff',
                      width: `${Math.max(editingText.length, 3) + 1}ch`,
                      minWidth: 32,
                    }}
                  />
                  {/* Keeps the word in edit mode (doesn't take the focus) */}
                  <EmojiButton keepFocus label="Add an emoji to this word"
                    onPick={e => setEditingText(insertAtCursor(inputRef.current, editingText, e))} />
                  </span>
                )
              }

              return (
                <span
                  key={w.id}
                  onClick={() => onSeek(relStart)}
                  onDoubleClick={() => onWordChange && startEdit(w)}
                  className="cursor-pointer rounded px-0.5 transition-colors"
                  style={{
                    background: isActive ? 'var(--accent)' : 'transparent',
                    color: isActive ? '#000' : 'var(--text)',
                    userSelect: 'none',
                  }}
                >
                  {w.word}
                </span>
              )
            })}
          </p>
        </div>
      ))}
    </div>
  )
}

function groupIntoSentences(words: TranscriptWord[]): Sentence[] {
  const sentences: Sentence[] = []
  let current: Sentence = { words: [], speaker_id: null }

  for (const w of words) {
    if (current.words.length > 0 && w.speaker_id !== current.speaker_id) {
      sentences.push(current)
      current = { words: [], speaker_id: w.speaker_id ?? null }
    }
    if (current.speaker_id === null) current.speaker_id = w.speaker_id ?? null
    current.words.push(w)

    if (/[.!?।]$/.test(w.word)) {
      sentences.push(current)
      current = { words: [], speaker_id: null }
    }
  }
  if (current.words.length) sentences.push(current)

  return sentences
}
