'use client'

import { useState } from 'react'
import { failedSays, move, timeLeft } from '@/modules/upload/uploadQueue'
import type { useUploadQueue } from '@/modules/upload/useUploadQueue'
import './takes-list.css'

/** Rows shown before "Show all": sixty of them would push the message off a phone's screen */
const FIRST = 4

/** The clips of a new edit, up to 60 (CLIPS_60): in their order, each to be moved or taken out with one hand, and how far the uploads are */
export function TakesList({ ids, title, onChange, up, most, price }: { ids: string[]; title: (id: string) => string; onChange: (ids: string[]) => void; up: ReturnType<typeof useUploadQueue>; most: number; /** Credits asked for reading the one going up */ price: number | null }) {
  const [all, setAll] = useState(false), [asking, setAsking] = useState<string | null>(null)
  const shown = all ? ids : ids.slice(0, FIRST)
  const to = (id: string, v: string) => { setAsking(null); const n = Number(v); if (v.trim() && Number.isInteger(n)) onChange(move(ids, ids.indexOf(id), n - 1)) }
  return (
    <div className="tl" data-takes={ids.length}>
      {up.open > 0 && (
        <div className="tl-up" role="status">
          {up.busy && <>
            <div className="tl-up-t"><span>Uploading {up.at} of {up.all}<small>{[`${up.percent}%`, timeLeft(up.secondsLeft)].filter(Boolean).join(' · ')}</small></span>
              <button type="button" onClick={up.stop}>Stop</button></div>
            <div className="tl-bar"><div style={{ width: `${up.percent}%` }} /></div>
          </>}
          {price !== null && (
            <div className="tl-ask">Reading this one costs {price} credits.
              <span><button type="button" onClick={up.payAll}>{up.all - up.q.done - up.failed > 1 ? 'OK, for all of them' : 'OK'}</button><button type="button" onClick={up.skip}>Leave it out</button></span></div>
          )}
          {up.failed > 0 && (
            <div className="tl-bad">{failedSays(up.q).map(s => <p key={s}>{s}</p>)}
              <span><button type="button" onClick={up.retry}>Try again</button><button type="button" onClick={up.dropFailed}>Go on without</button></span></div>
          )}
        </div>
      )}
      {ids.length > 0 && <div className="tl-head"><b>{ids.length} of {most} clips</b><span>{ids.length > 1 ? 'one edit, in this order' : 'one edit'}</span></div>}
      <ol className={`tl-list${all ? ' tl-list--all' : ''}`}>
        {shown.map((id, k) => (
          <li key={id}>
            {asking === id
              ? <input className="tl-n" type="number" inputMode="numeric" min={1} max={ids.length} defaultValue={k + 1} autoFocus aria-label={`Place of ${title(id)}`} onFocus={e => e.target.select()} onBlur={e => to(id, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } if (e.key === 'Escape') setAsking(null) }} />
              : <button type="button" className="tl-n" onClick={() => setAsking(id)} aria-label={`${title(id)} is number ${k + 1}: tap to give it another place`}>{k + 1}</button>}
            <span className="tl-t">{title(id)}</span>
            <button type="button" disabled={k === 0} onClick={() => onChange(move(ids, k, k - 1))} aria-label={`Move ${title(id)} up`}>↑</button>
            <button type="button" disabled={k === ids.length - 1} onClick={() => onChange(move(ids, k, k + 1))} aria-label={`Move ${title(id)} down`}>↓</button>
            <button type="button" onClick={() => onChange(ids.filter(x => x !== id))} aria-label={`Take out ${title(id)}`}>✕</button>
          </li>
        ))}
      </ol>
      {ids.length > FIRST && <button type="button" className="tl-more" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? 'Show fewer' : `Show all ${ids.length}`}</button>}
    </div>
  )
}
/** The clips of an edit that was sent: a few, and the rest behind a tap */
export function SentTakes({ takes }: { takes: { id: string; title: string | null }[] }) {
  const [all, setAll] = useState(false), some = 6, shown = all || takes.length <= some + 1 ? takes : takes.slice(0, some)
  return (
    <div className="pe-bubble-takes">
      {shown.map((t, k) => <span key={t.id} className="pe-chip pe-chip--small"><span className="pe-chip-n">{k + 1}</span>{t.title ?? 'Video'}</span>)}
      {shown.length < takes.length && <button type="button" className="pe-chip pe-chip--small tl-rest" onClick={() => setAll(true)}>and {takes.length - shown.length} more</button>}
    </div>
  )
}
