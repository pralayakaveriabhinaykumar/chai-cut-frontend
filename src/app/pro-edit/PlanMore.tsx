'use client'

// The plan card's additions (PLAN_MORE=on): what cannot be done, said before Go, and a talking head part by part. The parts can be
// put in another order or taken out: the edit keeps to what is left here.
import { useState } from 'react'
import type { Cannot, ShownMore, ShownPart } from '@/server/services/planMore'

/** What holds with the choices tapped: one that makes another kind of edit has its own list of what cannot be done, and no parts */
export function holdsNow(more: ShownMore, choices: Record<string, number | number[]>): { cannot: Cannot[]; list: boolean } {
  const other = Object.entries(choices).flatMap(([q, i]) => more.other[`${q}:${i}`] ?? []).at(-1)
  return { cannot: other?.cannot ?? more.cannot, list: more.parts.length > 0 && other?.list !== false }
}
export const secondsOf = (parts: ShownPart[], kept: string[]) => Math.round(parts.filter(p => kept.includes(p.id)).reduce((n, p) => n + p.seconds, 0))

export function CannotList({ items }: { items: Cannot[] }) {
  if (!items.length) return null
  const no = items.filter(c => !c.tries), tries = items.filter(c => c.tries)
  const list = (of: Cannot[]) => <ul className="pm-cannot">{of.map(c => <li key={c.words}><q>{c.words}</q><p>{c.why}</p><p className="pm-instead">{c.instead}</p></li>)}</ul>
  return (
    <>
      {no.length > 0 && <section aria-label="What I can’t do as you asked" data-plan-cannot><h2>What I can’t do as you asked</h2>{list(no)}</section>}
      {tries.length > 0 && <section aria-label="What I will try" data-plan-tries><h2>What I will try</h2>{list(tries)}</section>}
    </>
  )
}

const SEEN: Record<ShownPart['show'], string> = { speaker: 'The speaker on screen', broll: 'B-roll', graphic: 'Graphic', text: 'Big words' }
const seen = (p: ShownPart) => `${SEEN[p.show]}${p.what ? `: ${p.show === 'text' ? `“${p.what}”` : p.what}` : ''}${p.title ? ', with the title' : ''}`
const FIRST = 4

/** kept: the ids in it, in order */
export function PartsList({ parts, out, kept, onKept, disabled }: { parts: ShownPart[]; out: ShownMore['out']; kept: string[]; onKept: (ids: string[]) => void; disabled?: boolean }) {
  const [all, setAll] = useState(false), [told, setTold] = useState('')
  const mine = kept.flatMap(id => parts.find(p => p.id === id) ?? []), gone = parts.filter(p => !kept.includes(p.id))
  const move = (i: number, by: number) => { const ids = [...kept];[ids[i], ids[i + by]] = [ids[i + by], ids[i]]; onKept(ids); setTold(`Part ${i + 1} is now part ${i + by + 1}.`) }
  // (back where the plan had it: after the last part before it that is still in)
  const back = (p: ShownPart) => { const before = parts.slice(0, parts.indexOf(p)).reverse().find(x => kept.includes(x.id)), at = before ? kept.indexOf(before.id) + 1 : 0; onKept([...kept.slice(0, at), p.id, ...kept.slice(at)]); setTold('The part is back in.') }
  return (
    <section aria-label="Part by part" className={`pm-parts${all ? ' pm-parts--all' : ''}`} data-plan-parts>
      <h2>Part by part</h2>
      <p className="br-note pm-may">This is a plan and may shift a little when I make it. If something in it can’t be done, I tell you with the video.</p>
      <ol>
        {mine.map((p, i) => (
          <li key={p.id} data-part={p.id}>
            <span className="pm-pic">{p.url ? <img src={p.url} alt="" loading="lazy" /> : <span className="br-nopic" />}<b>{i + 1}</b></span>
            <div className="pm-what"><p className="pm-says">{p.says}</p><small>{seen(p)}</small><small>About {Math.max(1, Math.round(p.seconds))} s</small></div>
            <div className="pm-tools">
              <button type="button" disabled={disabled || !i} onClick={() => move(i, -1)} aria-label={`Move part ${i + 1} up`}>↑</button>
              <button type="button" disabled={disabled || i === mine.length - 1} onClick={() => move(i, 1)} aria-label={`Move part ${i + 1} down`}>↓</button>
              <button type="button" disabled={disabled || mine.length < 2} onClick={() => { onKept(kept.filter(id => id !== p.id)); setTold('The part is taken out.') }} aria-label={`Take part ${i + 1} out`}>✕</button>
            </div>
          </li>
        ))}
      </ol>
      {mine.length > FIRST && <button type="button" className="pe-btn pm-all" aria-expanded={all} onClick={() => setAll(v => !v)}>{all ? 'Show fewer parts' : `Show all ${mine.length} parts`}</button>}
      <p className="br-note">{mine.length} {mine.length === 1 ? 'part' : 'parts'}, about {secondsOf(parts, kept)} seconds in all.</p>
      {gone.length > 0 && <div className="pm-gone"><h3>Taken out by you</h3>{gone.map(p => <p key={p.id}><span>{p.says}</span><button type="button" className="pe-btn" disabled={disabled} onClick={() => back(p)}>Put back</button></p>)}</div>}
      {out.length > 0 && <details className="pm-out"><summary>{out.length} {out.length === 1 ? 'line' : 'lines'} I would leave out</summary><ul>{out.map((o, i) => <li key={i}><q>{o.says}</q> {o.why}</li>)}</ul></details>}
      <span className="pm-told" role="status">{told}</span>
    </section>
  )
}
