'use client'

// "These two look almost the same. Which one should I use?" on the plan card: both pictures side by side (wide ones under each other on a
// phone), a tap on one, or "You choose". The worker asks it (its SHOT_ASK, lib/sameShot.ts); without both pictures it is not shown.
import { useState } from 'react'
import type { ChatBrief } from '@/server/services/proEditChat'
import { canShow } from './twoPictures'
import './same-shot.css'

type Question = ChatBrief['questions'][number]

export function SameShot({ q, chosen, onChoose }: { q: Question; chosen?: number; onChoose: (i: number) => void }) {
  const [broken, setBroken] = useState<Record<number, true>>({})
  if (!canShow(q)) return null
  const on = chosen ?? q.guess, shape = Math.min(16 / 9, Math.max(9 / 16, q.choices[0].photo!.shape || 9 / 16))
  return (
    <fieldset className="br-q ss" data-brief-question={q.id}>
      <legend>{q.ask}</legend>
      {q.why && <p>{q.why}</p>}
      <div className={`ss-row${shape > 1 ? ' ss-row--wide' : ''}`}>
        {q.choices.map((c, i) => (
          <label key={i} className={`ss-pick${on === i ? ' ss-pick--on' : ''}${c.photo ? '' : ' ss-pick--you'}`}>
            {c.photo && (broken[i]
              ? <span className="ss-none" style={{ aspectRatio: shape }}>The picture did not load</span>
              : <img src={c.url!} alt={`${c.say}, ${c.does}`} style={{ aspectRatio: shape }} onError={() => setBroken(b => ({ ...b, [i]: true }))} />)}
            <span className="ss-say">
              <input type="radio" name={q.id} checked={on === i} onClick={() => onChoose(i)} onChange={() => onChoose(i)} />
              <span>{c.say}{c.does && <small>{c.does}</small>}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
