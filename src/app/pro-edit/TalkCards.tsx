'use client'

// What is said in a finished talking head edit, line by line, with the graphics and B-roll on each line, to change by hand: a line taken out,
// brought back, moved or made shorter, a shot taken out. Nothing is made until the button. Its look is that of the reels' cards (ShotCards.tsx).
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { inPlan, LEAST_WORDS, lengthOf, lineMs, moveLine, oddLines, planOf, samePlan, saysPlan, setIn, setShot, shotOn, trim, wordsIn, type TalkLine, type TalkPlan, type TalkRow, type TalkShot } from './talkRow'

const FEW = 8
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`, clock = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min ${s % 60} s` }
const quote = (t: string) => `“${t.length > 60 ? `${t.slice(0, 60).replace(/\s+\S*$/, '')} …` : t}”`
const post = async (chatId: string, body: object) => {
  const res = await fetch(`/api/pro-edit/${chatId}/talk-cards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null), data = await res?.json().catch(() => null)
  return res?.ok ? { data } : { error: (data?.error as string | undefined) ?? 'Could not send. Try again.' }
}
type Sent = { notKept?: string[]; older?: boolean; kept?: boolean }

export function TalkCards({ chatId, editId, onSent }: { chatId: string; editId: string; onSent: (r: Sent) => void }) {
  const [row, setRow] = useState<TalkRow | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    fetch(`/api/pro-edit/${chatId}/talk-cards?edit=${editId}`).then(async r => { const d = await r.json().catch(() => ({})); if (gone) return; if (r.ok) setRow(d); else setError(d.error ?? 'The lines could not be loaded.') }).catch(() => { if (!gone) setError('The lines could not be loaded.') })
    return () => { gone = true }
  }, [chatId, editId])
  if (!row) return error ? <p className="pe-meta" role="status">{error}</p> : null
  return <Lines key={editId} chatId={chatId} row={row} onSent={onSent} />
}

export function Lines({ chatId, row, first, onSent }: { chatId: string; row: TalkRow; /** A plan to go on from */ first?: TalkPlan; onSent: (r: Sent) => void }) {
  const made = planOf(row), byId = new Map(row.lines.map(l => [l.id, l]))
  const [steps, setSteps] = useState<TalkPlan[]>(first ? [made, first] : [made])
  const [chosen, setChosen] = useState<string | null>(null)
  const [cutting, setCutting] = useState(false)
  const [all, setAll] = useState(false)
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null)
  const [said, setSaid] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLOListElement>(null), start = useRef<{ id: string; y: number } | null>(null)
  const plan = steps[steps.length - 1], on = inPlan(plan), changed = !samePlan(plan, made), out = plan.lines.filter(l => !l.in).map(l => byId.get(l.id)!), odd = changed ? oddLines(row, plan) : [], few = !all && on.length > FEW + 2, shown = few ? on.slice(0, FEW) : on
  const cutOf = (id: string) => plan.lines.find(l => l.id === id)!.cut, text = (l: TalkLine) => wordsIn(l, cutOf(l.id)).map(w => w.t).join(' ')

  function change(next: TalkPlan, says: string) { if (next === plan) return; setSteps(s => [...s, next]); setSaid(says); setError(null) }
  const card = (id: string) => list.current?.querySelector<HTMLButtonElement>(`[data-line="${id}"]`), focus = (id?: string) => requestAnimationFrame(() => { if (id) { card(id)?.focus(); card(id)?.scrollIntoView({ block: 'nearest' }) } })
  const choose = (id: string) => { setChosen(c => c === id ? null : id); setCutting(false) }
  function move(id: string, to: number) {
    const next = moveLine(plan, id, to)
    if (to >= FEW) setAll(true)
    change(next, `${quote(text(byId.get(id)!))} is line ${to + 1} of ${on.length} now.`); requestAnimationFrame(() => card(id)?.scrollIntoView({ block: 'nearest' }))
  }
  function takeOut(id: string) {
    if (on.length < 2) { setError('One line has to stay in the video.'); return }
    const i = on.indexOf(id); change(setIn(plan, row, id, false), `${quote(text(byId.get(id)!))} is out. ${on.length - 1} lines are left.`); setChosen(null); setCutting(false); focus(on[i + 1] ?? on[i - 1])
  }
  function bring(id: string) { const next = setIn(plan, row, id, true), at = inPlan(next).indexOf(id); if (at >= FEW) setAll(true); change(next, `${quote(text(byId.get(id)!))} is back, as line ${at + 1}.`); setChosen(id); setCutting(false); focus(id) }
  const keys = (e: KeyboardEvent, id: string) => { const i = on.indexOf(id), to = { ArrowUp: i - 1, ArrowDown: i + 1 }[e.key]; if (to === undefined || !shown[to]) return; e.preventDefault(); focus(shown[to]) }

  // (dragged by its handle: the line goes where the pointer is among the others, and the page scrolls at its ends)
  function grab(e: PointerEvent, id: string) { if (sending || e.button) return; e.preventDefault(); start.current = { id, y: e.clientY }; list.current?.setPointerCapture(e.pointerId) }
  function pull(e: PointerEvent) {
    const s = start.current
    if (!s || (!drag && Math.abs(e.clientY - s.y) < 6)) return
    const page = list.current?.closest('.pe-scroll')
    if (page) { const b = page.getBoundingClientRect(); if (e.clientY > b.bottom - 60) page.scrollTop += 14; else if (e.clientY < b.top + 60) page.scrollTop -= 14 }
    const to = shown.filter(id => id !== s.id).filter(id => { const b = card(id)?.closest('li')?.getBoundingClientRect(); return !!b && b.top + b.height / 2 < e.clientY }).length
    setDrag({ id: s.id, to })
  }
  function drop() { start.current = null; if (drag && on.indexOf(drag.id) !== drag.to) move(drag.id, drag.to); setDrag(null) }

  async function send() {
    setSending(true); setError(null)
    const r = await post(chatId, { edit_id: row.edit_id, plan })
    if ('data' in r) { onSent(r.data ?? {}); return }
    setError(r.error ?? null); setSending(false)
  }

  const shotRow = (s: TalkShot, lineIn: boolean) => {
    const is = shotOn(plan, s), name = s.kind === 'graphic' ? 'Graphic' : 'B-roll'
    return (
      <li key={s.id} className={`tc-shot${is || s.gone ? '' : ' tc-shot--off'}`}>
        {s.url ? <img src={s.url} alt="" loading="lazy" /> : <span className="sc-nopic" />}
        <span className="tc-shot-what" dir="auto"><small>{name}{is && s.ms ? ` · ${secs(s.ms)}` : ''}{is || s.gone ? '' : ' · out'}</small>{s.what || 'No words in it'}</span>
        {s.gone ? <small className="tc-note">Comes back with the line</small>
          : lineIn && <button type="button" className="pe-btn pe-btn--edit" disabled={sending} aria-label={`${is ? 'Take out' : 'Bring back'} the ${s.kind === 'graphic' ? 'graphic' : 'B-roll shot'} ${s.what}`} onClick={() => change(setShot(plan, s, !is), `The ${name === 'Graphic' ? 'graphic' : 'B-roll shot'} ${quote(s.what)} is ${is ? 'out' : 'back'}.`)}>{is ? 'Take out' : 'Bring back'}</button>}
      </li>
    )
  }
  return (
    <section className="sc tc" aria-label="The lines of this video">
      <h2>The lines</h2>
      <p className="sc-hint">This is what you say in the video, in order. Tap a line to move it, make it shorter or take it out. The graphics and B-roll on a line go with it.</p>
      <ol ref={list} className={`tc-list${drag ? ' sc-row--drag' : ''}`} aria-label="The lines, in order" onPointerMove={pull} onPointerUp={drop} onPointerCancel={() => { start.current = null; setDrag(null) }}>
        {shown.map((id, i) => {
          const l = byId.get(id)!, cut = cutOf(id), open = chosen === id, from = drag ? on.indexOf(drag.id) : -1, left = l.words.length - cut[0] - cut[1]
          return (
            <li key={id} className={`tc-line${open ? ' tc-line--on' : ''}${drag?.id === id ? ' sc-li--held' : drag && drag.to === i ? drag.to > from ? ' tc-line--after' : ' tc-line--before' : ''}`}>
              <div className="tc-top">
                <button type="button" data-line={id} className="tc-card" aria-expanded={open} onClick={() => choose(id)} onKeyDown={e => keys(e, id)} aria-label={`Line ${i + 1} of ${on.length}: ${text(l)}, ${secs(lineMs(l, cut))}`}>
                  <span className="tc-pic">{l.url ? <img src={l.url} alt="" draggable={false} loading="lazy" /> : <span className="sc-nopic" />}<span className="sc-n">{i + 1}</span></span>
                  <span className="tc-said" dir="auto">{open && cutting ? l.words.map((w, k) => k < cut[0] || k >= l.words.length - cut[1] ? <s key={k}>{w.t} </s> : <span key={k}>{w.t} </span>) : text(l)}<small>{secs(lineMs(l, cut))}{cut[0] + cut[1] ? ` · ${cut[0] + cut[1]} ${cut[0] + cut[1] === 1 ? 'word' : 'words'} out` : ''}</small></span>
                </button>
                <span className="tc-grip" aria-hidden onPointerDown={e => grab(e, id)}>⠿</span>
              </div>
              {odd.includes(id) && <p className="tc-odd">This line starts with {quote(l.words[0].t.replace(/[,.]$/, ''))}. It may sound strange here, because another line is before it now. You can still use it.</p>}
              {open && (
                <div className="sc-tools" role="group" aria-label={`Line ${i + 1}`}>
                  <button type="button" className="pe-btn pe-btn--edit" disabled={sending || i === 0} onClick={() => move(id, i - 1)}>↑ Up</button>
                  <button type="button" className="pe-btn pe-btn--edit" disabled={sending || i === on.length - 1} onClick={() => move(id, i + 1)}>↓ Down</button>
                  <button type="button" className="pe-btn pe-btn--edit" disabled={sending || l.words.length <= LEAST_WORDS} aria-expanded={cutting} onClick={() => setCutting(c => !c)}>Shorten</button>
                  <button type="button" className="pe-btn pe-btn--edit" disabled={sending || on.length < 2} onClick={() => takeOut(id)}>Take out</button>
                </div>
              )}
              {open && on.length < 2 && <p className="sc-hint">This is the last line, so it has to stay.</p>}
              {open && cutting && (
                <div className="tc-cut" role="group" aria-label="Words at the start and the end">
                  {(['Start', 'End'] as const).map((name, end) => (
                    <div key={name}><b>{name}</b>
                      <button type="button" className="pe-btn pe-btn--edit" disabled={sending || left <= LEAST_WORDS} aria-label={`${name}: take a word out`} onClick={() => { const n = trim(plan, row, id, end as 0 | 1, 1); change(n, `The line is now: ${wordsIn(l, n.lines.find(x => x.id === id)!.cut).map(w => w.t).join(' ')}`) }}>− 1 word</button>
                      <button type="button" className="pe-btn pe-btn--edit" disabled={sending || !cut[end]} aria-label={`${name}: put a word back`} onClick={() => { const n = trim(plan, row, id, end as 0 | 1, -1); change(n, `The line is now: ${wordsIn(l, n.lines.find(x => x.id === id)!.cut).map(w => w.t).join(' ')}`) }}>+ 1 word</button>
                    </div>
                  ))}
                </div>
              )}
              {l.shots.length > 0 && <ul className="tc-shots" aria-label={`On line ${i + 1}`}>{l.shots.map(s => shotRow(s, true))}</ul>}
            </li>
          )
        })}
      </ol>
      {few && <button type="button" className="pe-btn pe-btn--edit" onClick={() => setAll(true)}>Show all {on.length} lines</button>}
      {row.loose.length > 0 && <div><p className="sc-label">Other graphics and B-roll</p><ul className="tc-shots">{row.loose.map(s => shotRow(s, true))}</ul></div>}
      {out.length > 0 && (
        <div>
          <p className="sc-label">Not in the video</p>
          <ul className="tc-list" aria-label="Lines that are not in the video">
            {out.map(l => (
              <li key={l.id} className="tc-line tc-line--out">
                <div className="tc-top">
                  <span className="tc-said" dir="auto">{text(l)}<small>{secs(lineMs(l, cutOf(l.id)))}{l.short ? ' · left out to make the video shorter' : ''}{l.shots.some(s => s.gone || shotOn(plan, s)) ? ' · its graphics and B-roll come back with it' : ''}</small></span>
                  <button type="button" className="pe-btn pe-btn--edit" disabled={sending} aria-label={`Bring back: ${text(l)}`} onClick={() => bring(l.id)}>Bring back</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="sr-only" role="status">{said}</p>
      {error && <p className="pe-failed" role="alert">{error}</p>}
      {changed && (
        <div className="tc-go">
          <p className="sc-hint">{saysPlan(row, plan)}. The video will be about {clock(lengthOf(row, plan))} long.</p>
          <div className="pe-actions">
            <button type="button" className="pe-btn pe-btn--main" disabled={sending} onClick={send}>{sending ? 'Sending…' : 'Make the video again'}</button>
            <button type="button" className="pe-btn pe-btn--edit" disabled={sending} onClick={() => { setSteps(s => s.length > 1 ? s.slice(0, -1) : s); setSaid('The last step is undone.'); setError(null) }}>Undo</button>
            <button type="button" className="pe-btn pe-btn--edit tc-over" disabled={sending} onClick={() => { setSteps([made]); setChosen(null); setCutting(false); setSaid('The lines are as they are in the video.'); setError(null) }}>Start over</button>
          </div>
        </div>
      )}
    </section>
  )
}

export interface ClashItem { part: string; name: string }
/** The same part changed in the chat and by hand: which one stays. The question itself is the reply above it */
export function ClashChoice({ chatId, editId, items, onSent }: { chatId: string; editId: string; items: ClashItem[]; onSent: (r: Sent) => void }) {
  const [choices, setChoices] = useState<Record<string, 'keep' | 'override'>>({}), [sending, setSending] = useState(false), [error, setError] = useState<string | null>(null)
  async function send(clash: object) {
    setSending(true); setError(null)
    const r = await post(chatId, { edit_id: editId, clash })
    if ('data' in r) onSent(r.data ?? {}); else { setError(r.error ?? null); setSending(false) }
  }
  return (
    <section className="sc tc" aria-label="Your answer">
      {items.map((c, i) => (
        <div key={c.part} className="sc-tools" role="group" aria-label={`${i + 1}. ${c.name}`}>
          {items.length > 1 && <b className="tc-q">{i + 1}. {c.name.replace(/^./, x => x.toUpperCase())}</b>}
          {([['keep', 'OK, keep it as it is'], ['override', 'Override with my new change']] as const).map(([k, says]) => <button key={k} type="button" className={`pe-btn ${choices[c.part] === k ? 'pe-btn--main' : 'pe-btn--edit'}`} aria-pressed={choices[c.part] === k} disabled={sending} onClick={() => setChoices(v => ({ ...v, [c.part]: k }))}>{says}</button>)}
        </div>
      ))}
      {error && <p className="pe-failed" role="alert">{error}</p>}
      <div className="pe-actions">
        <button type="button" className="pe-btn pe-btn--main" disabled={sending || items.some(c => !choices[c.part])} onClick={() => send({ choices })}>{sending ? 'Sending…' : 'Send my answer'}</button>
        <button type="button" className="pe-btn pe-btn--edit" disabled={sending} onClick={() => send({ cancel: true })}>Cancel, change nothing</button>
      </div>
    </section>
  )
}
