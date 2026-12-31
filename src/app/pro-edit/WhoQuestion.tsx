'use client'

// "Who should I focus on?": the faces, any number of them tapped, or "No particular focus". On the plan card, and under a finished reel.
import { useId, useState } from 'react'
import type { ChatBrief } from '@/server/services/proEditChat'
import { answerOf, countOf, tapped, typedOf } from './whoPick'
import './who.css'

type Question = ChatBrief['questions'][number]
const Tick = () => <span className="wq-tick" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
/** A picture that is missing or does not load leaves its place: the words are still there to tap */
function Face({ url }: { url: string | null }) {
  const [lost, setLost] = useState<string | null>(null)
  return url && lost !== url ? <img src={url} alt="" onError={() => setLost(url)} /> : <span className="wq-noface" aria-hidden="true" />
}

function Faces({ faces, none, on, onOn, naming }: { faces: { say: string; url: string | null; note?: string; person?: string }[]; none: { say: string; note?: string }; on: number[]; onOn: (on: number[]) => void; naming?: { names: Record<string, string>; onName: (person: string, name: string) => void } }) {
  const last = faces.length, count = countOf(on, last)
  return (
    <>
      <div className="wq-grid">
        {faces.map((f, i) => (
          <div key={i} className="wq-one">
            <label className="wq-face">
              <input type="checkbox" checked={on.includes(i)} onChange={() => onOn(tapped(on, i, last))} />
              <Face url={f.url} /><Tick />
              <span>{f.say}{f.note && <small>{f.note}</small>}</span>
            </label>
            {naming && f.person && on.includes(i) && <input className="wq-name" maxLength={40} placeholder="Name (optional)" aria-label={`Name of: ${f.say}. Optional, so I know them next time`} value={naming.names[f.person] ?? ''} onChange={e => naming.onName(f.person!, e.target.value)} />}
          </div>
        ))}
      </div>
      <label className="wq-none">
        <input type="checkbox" checked={on.includes(last)} onChange={() => onOn(tapped(on, last, last))} />
        <span>{none.say}{none.note && <small>{none.note}</small>}</span>
      </label>
      <p className="wq-count" role="status" data-who-count>{count}</p>
    </>
  )
}

/** On the plan card. Nothing tapped yet: our pick stands, unless they must answer */
export function WhoQuestion({ q, value, onValue, names, onName, remembered, disabled }: { q: Question; value: number | number[] | undefined; onValue: (v: number | number[] | undefined) => void; names: Record<string, string>; onName: (person: string, name: string) => void; remembered?: string; disabled?: boolean }) {
  const faces = q.choices.filter(c => c.person), last = faces.length, none = q.choices[last]
  const on = value !== undefined ? [value].flat() : q.must ? [] : [q.guess], pick = (i: number) => i === q.guess && !q.must && !q.picked ? 'My pick' : undefined
  // (the last face tapped out again: nobody in particular, or, where they must answer, not answered)
  const set = (next: number[]) => onValue(next.length ? answerOf(next) : q.must ? undefined : last)
  return (
    <fieldset className="br-q wq" data-brief-question="main" disabled={disabled}>
      <legend>{q.ask}</legend>
      {q.why && <p>{q.why}</p>}
      <p>Tap one person or more.</p>
      {remembered && <p data-remembered>{remembered}</p>}
      <Faces faces={faces.map((c, i) => ({ say: c.say, url: c.url, person: c.person, note: pick(i) }))} none={{ say: none?.say ?? 'No particular focus', note: pick(last) ?? none?.does }} on={on} onOn={set} naming={value === undefined ? undefined : { names, onName }} />
    </fieldset>
  )
}
/** What was tapped on the plan before this one, as an answer */
export function pickedBefore(q: Question): number | number[] | undefined {
  if (q.id !== 'main' || !q.picked) return undefined
  const on = q.choices.flatMap((c, i) => c.person && q.picked!.includes(c.person) ? [i] : [])
  return on.length ? answerOf(on) : q.choices.findIndex(c => !c.person)
}

/** Asked about a finished reel: nothing is made before they have said who. What they tapped is sent as their message */
export function WhoAsked({ which, onAnswer }: { which: { what: string; url: string | null }[]; onAnswer?: (text: string) => void }) {
  const [on, setOn] = useState<number[]>([]), id = useId()
  return (
    <fieldset className="wq" disabled={!onAnswer} aria-labelledby={id} data-who-asked>
      <p id={id} className="wq-hint">Tap one person or more.</p>
      <Faces faces={which.map((s, i) => ({ say: `${i + 1}. ${s.what}`, url: s.url }))} none={{ say: 'No particular focus' }} on={on} onOn={setOn} />
      <button type="button" className="pe-btn pe-btn--main" disabled={!on.length} onClick={() => onAnswer?.(typedOf(on, which.length))} data-who-go>Change the video</button>
    </fieldset>
  )
}
