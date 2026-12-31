'use client'

// What they typed while a video was being made (CHAT_MORE): it waits here and goes by itself when the video is ready. One that could not
// be sent says why, and is theirs to send again or to start a new edit with.
import { useState } from 'react'
import type { Aside, NextUp as Next } from '@/server/services/proEditMore'

export function NextUp({ chatId, items, making, canSend, onChanged, onNew }: { chatId: string; items: Next[]; /** The video before it is not there yet */ making: boolean; /** There is a finished video to change */ canSend: boolean; onChanged: () => void; onNew: (text: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  async function ask(id: string, method: 'POST' | 'DELETE') {
    setBusy(id); setError(null)
    const res = await fetch(`/api/pro-edit/${chatId}/next`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => null)
    if (!res?.ok) setError({ id, text: (await res?.json().catch(() => null))?.error ?? 'That did not work. Try again.' })
    setBusy(null); onChanged()
  }
  return items.map(m => (
    <div key={m.id} className="nx" data-next={m.held ? 'held' : 'waiting'}>
      <div className="pe-user"><div className="pe-bubble nx-bubble"><div className="pm-lines">{m.text}</div></div></div>
      <div className="nx-row">
        <p className={m.held ? 'nx-why nx-why--held' : 'nx-why'} role="status">{m.held ? m.why ?? 'This was not sent.' : making ? 'I’ll do this next, when this video is ready.' : 'I’m starting on this now.'}</p>
        {m.held && canSend && <button type="button" className="pe-btn nx-btn" disabled={!!busy} onClick={() => ask(m.id, 'POST')}>Send now</button>}
        {m.held && !canSend && !making && <button type="button" className="pe-btn nx-btn" onClick={() => onNew(m.text)}>Start a new edit with this</button>}
        <button type="button" className="pe-btn nx-btn" disabled={!!busy} onClick={() => ask(m.id, 'DELETE')} aria-label={`Remove: ${m.text.slice(0, 60)}`}>Remove</button>
      </div>
      {error?.id === m.id && <p className="nx-why nx-why--held" role="alert">{error.text}</p>}
    </div>
  ))
}

/** "wait", with the answer: nothing was made of it */
export const Asides = ({ items }: { items?: Aside[] }) => items?.map(a => (
  <div key={a.id} className="nx" data-aside>
    <div className="pe-user"><div className="pe-bubble"><div className="pm-lines">{a.text}</div></div></div>
    <div className="pe-ai"><div className="pe-avatar">✦</div><div className="pe-ai-body"><p className="pe-reply" role="status">{a.answer}</p></div></div>
  </div>
))

const KEY = 'pro-edit-again'
/** Their words and clips taken along to a new edit */
export const takeAlong = (a: { text: string; takes: string[] }) => { try { sessionStorage.setItem(KEY, JSON.stringify(a)) } catch { /* the words are still in this chat */ } }
export function takenAlong(): { text: string; takes: string[] } | null {
  try {
    const a = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { text?: unknown; takes?: unknown } | null
    sessionStorage.removeItem(KEY)
    return a && typeof a.text === 'string' ? { text: a.text, takes: Array.isArray(a.takes) ? a.takes.filter((t): t is string => typeof t === 'string') : [] } : null
  } catch { return null }
}
