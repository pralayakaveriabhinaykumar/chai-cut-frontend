'use client'

// "What should I highlight?": the moments as pictures, several may be tapped, or "You choose" (the same as none tapped).
import { useState } from 'react'
import type { ChatBrief } from '@/server/services/proEditChat'
import { toggled } from './highlightPick'
import './highlight.css'

type Question = ChatBrief['questions'][number]

export function HighlightQuestion({ q, picked, onPicked, disabled }: { q: Question; picked: string[]; onPicked: (shots: string[]) => void; disabled?: boolean }) {
  const none = q.choices.find(c => !c.shot)
  return (
    <fieldset className="br-q hl" data-brief-question="highlight" disabled={disabled}>
      <legend>{q.ask}</legend>
      {q.why && <p>{q.why}</p>}
      <div className="hl-grid">
        {q.choices.map(c => c.shot && (
          <label key={c.shot} className="hl-shot">
            <input type="checkbox" checked={picked.includes(c.shot)} onChange={() => onPicked(toggled(picked, c.shot!))} />
            <Picture url={c.url} />
            <span className="hl-tick" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
            <span className="hl-say">{c.say}</span>
          </label>
        ))}
      </div>
      {none && (
        <label className="hl-none">
          <input type="checkbox" checked={!picked.length} onChange={() => onPicked([])} />
          <span>{none.say}{none.does && <small>{none.does}</small>}</span>
        </label>
      )}
    </fieldset>
  )
}

/** A picture that is missing or does not load leaves its place, and the words are still there to tap */
function Picture({ url }: { url: string | null }) {
  const [lost, setLost] = useState<string | null>(null)
  return url && lost !== url ? <img src={url} alt="" onError={() => setLost(url)} /> : <span className="hl-nopic">No picture</span>
}
