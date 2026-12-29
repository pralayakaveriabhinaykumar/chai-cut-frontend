'use client'

// The shots of a finished reel as a row of cards, to change by hand: one taken out, moved, put in another's place, brought back.
// Nothing is made until the button. By mouse a card is dragged, by finger by its handle, by keyboard with the buttons under the row.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { bring, landing, lengthOf, move, nextFree, repair, rowOf, same, seconds, swap, takeOut, wrongIn, type Locks, type Place, type Shot, type ShotRow } from './shotRow'

const NOUN = (kind: ShotRow['kind']) => kind === 'steps' ? 'step' : 'shot'
/** What the row is, by the kind of reel it is of */
const HINT = (s: ShotRow): string => ({
  music: `The places lie on the beats${s.song ? ` of ${s.song.replace(/-/g, ' ')}` : ''}. A shot takes the length of the place you put it in.`,
  making: `The places lie on the beats${s.song ? ` of ${s.song.replace(/-/g, ' ')}` : ''}. A shot takes the length of the place you put it in, and what is made stays in the order it is made.`,
  voice: 'The pictures change where your sentences do. A shot takes the length of the place you put it in; when one is taken out, the shot beside it stays on.',
  vlog: 'You are seen as you say it, and that stays. The other shots lie over you: take one out and you are seen there, or lay another one there.',
  dance: 'Your recording plays in one piece, and every picture of them is the moment you hear. Swap a picture for another camera, or take out a look at what is round them.',
  steps: 'A card for each step, in the order you did them. Take out one that is not needed; you can bring it back.',
})[s.kind]
export function ShotCards({ chatId, editId, refused, sent, onSent }: { chatId: string; editId: string; /** Why the last row made no reel */ refused?: string | null; /** That row, to go on from */ sent?: Place[] | null; onSent: () => void }) {
  const [shots, setShots] = useState<ShotRow | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    fetch(`/api/pro-edit/${chatId}/cards?edit=${editId}`).then(async r => { const d = await r.json().catch(() => null); if (gone) return; if (r.ok) setShots(d); else setError(d?.error ?? 'The shots could not be loaded.') }, () => { if (!gone) setError('The shots could not be loaded.') })
    return () => { gone = true }
  }, [chatId, editId])
  if (!shots) return error ? <p className="pe-meta" role="status">{error}</p> : null
  return <Row key={editId} chatId={chatId} shots={shots} refused={refused ?? null} first={sent ?? null} onSent={onSent} />
}

export function Row({ chatId, shots, refused, first, onSent }: { chatId: string; shots: ShotRow; refused: string | null; first: Place[] | null; onSent: () => void }) {
  const made = rowOf(shots.cards), all = new Map([...shots.spare, ...shots.cards].map(s => [s.window, s]))
  const [steps, setSteps] = useState<Place[][]>(first?.every(p => all.has(p.window)) ? [made, first] : [made])
  const [on, setOn] = useState(0)
  const [picking, setPicking] = useState<'swap' | 'bring' | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const [said, setSaid] = useState('')
  const [error, setError] = useState<string | null>(refused)
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLOListElement>(null), start = useRef<{ i: number; x: number } | null>(null), picker = useRef<HTMLDivElement>(null)
  const row = steps[steps.length - 1], at = Math.min(on, row.length - 1), here = all.get(row[at]?.window), changed = !same(row, made), wrong = changed ? wrongIn(row, shots.cards, w => all.get(w), shots.fewest) : null, fix = !wrong?.short ? null : repair(row, shots.cards, w => all.get(w), shots.spare)
  /** Why not, for the card that is chosen. Said when it is tried */
  const lock = (what: keyof Locks) => here?.locks?.[what] ?? shots.locks?.[what], not = (why: string) => { setSaid(''); setPicking(null); setError(why) }
  const find = (w: string) => all.get(w), noun = NOUN(shots.kind), Noun = noun === 'step' ? 'Step' : 'Shot', name = (w: string) => `“${all.get(w)?.what || 'a shot'}”`
  useEffect(() => { if (picking) picker.current?.querySelector('button')?.focus() }, [picking])

  const card = (i: number) => list.current?.querySelectorAll<HTMLButtonElement>('.sc-card')[i]
  const focus = (i: number) => requestAnimationFrame(() => { card(i)?.focus(); card(i)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) })
  function change(next: Place[], i: number, says: string) { setSteps(s => [...s, next]); setOn(i); setSaid(says); setError(null); setPicking(null) }
  function shift(from: number, wish: number) {
    const why = all.get(row[from].window)?.locks?.move ?? shots.locks?.move, to = landing(row, from, wish, find)
    if (why) { not(why); return }
    if (from === to || !row[to]) return
    change(move(row, from, to, find), to, `${name(row[from].window)} is now ${noun} ${to + 1} of ${row.length}.`)
    requestAnimationFrame(() => card(to)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  }
  function choose(window: string) {
    if (picking === 'swap') { change(swap(row, at, window), at, `${name(window)} is in the place of ${name(row[at].window)}, ${noun} ${at + 1}.`); focus(at); return }
    const b = bring(row, window, at, shots.cards, find)
    change(b.row, b.at, `${name(window)} is in, as ${noun} ${b.at + 1} of ${b.row.length}.`); focus(b.at)
  }
  function out() { const why = lock('out'); if (why) { not(why); return } const left = takeOut(row, at), i = Math.min(at, left.length - 1); change(left, i, `${name(row[at].window)} is out. ${left.length} ${noun}s are left.`); focus(i) }
  function undo() { const back = steps.length > 1 ? steps.slice(0, -1) : steps; setSteps(back); setSaid('The last step is undone.'); setError(null); if (back.length === 1) focus(Math.min(at, back[0].length - 1)) }
  const open = (what: 'swap' | 'bring') => { const why = lock(what); if (why) not(why); else { setError(null); setPicking(p => p === what ? null : what) } }
  const keys = (e: KeyboardEvent, i: number) => { const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: row.length - 1 }[e.key]; if (to === undefined || !row[to]) return; e.preventDefault(); setOn(to); focus(to) }

  // (dragged: the card goes where the pointer is among the others, and the row scrolls at its ends)
  function grab(e: PointerEvent, i: number, handle: boolean) { if (shots.locks?.move || all.get(row[i].window)?.locks?.move || sending || e.button || (!handle && e.pointerType !== 'mouse')) return; e.stopPropagation(); start.current = { i, x: e.clientX }; list.current?.setPointerCapture(e.pointerId) }
  function pull(e: PointerEvent) {
    const s = start.current, box = list.current?.getBoundingClientRect()
    if (!s || !box || (!drag && Math.abs(e.clientX - s.x) < 6)) return
    if (e.clientX > box.right - 40 && e.movementX > 0) list.current!.scrollLeft += 14; else if (e.clientX < box.left + 40 && e.movementX < 0) list.current!.scrollLeft -= 14
    const mids = row.map((_, k) => { const b = card(k)!.getBoundingClientRect(); return b.left + b.width / 2 }), others = mids.filter((_, k) => k !== s.i)
    setDrag({ from: s.i, to: landing(row, s.i, others.filter(m => m < e.clientX).length, find) })
  }
  function drop() { const s = start.current; start.current = null; if (drag) shift(drag.from, drag.to); else if (s) { setOn(s.i); card(s.i)?.focus() } setDrag(null) }

  async function send() {
    setSending(true); setError(null)
    const res = await fetch(`/api/pro-edit/${chatId}/cards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ edit_id: shots.edit_id, cards: row }) }).catch(() => null)
    if (res?.ok) { onSent(); return }
    setError((await res?.json().catch(() => null))?.error ?? 'Could not send. Try again.'); setSending(false)
  }

  const used = new Set(row.map(p => p.window)), outNow = shots.cards.filter(c => !used.has(c.window)), goes = (s: Shot) => !used.has(s.window) && !s.locks?.move && (picking === 'swap' ? s.only === undefined ? !/^\d+:/.test(s.window) || s.window.startsWith(`${row[at]?.place}:`) : s.only === row[at]?.place : s.only === undefined), back = [...outNow, ...shots.spare.filter(s => s.out)].filter(goes), fresh = shots.spare.filter(s => !s.out && goes(s)), long = picking === 'swap' && row[at] ? lengthOf(row[at], shots.cards) : null
  const options = (label: string, some: Shot[]) => some.length > 0 && (
    <div role="group" aria-label={label}>
      <p className="sc-label">{label}</p>
      <div className="sc-options">{some.map(s => {
        const short = long !== null && s.fills_ms < long
        return <button key={s.window} type="button" className="sc-option" disabled={short} onClick={() => choose(s.window)}>{s.url ? <img src={s.url} alt="" loading="lazy" /> : <span className="sc-nopic" />}<span>{s.what || 'No description'}{short && <small>Too short for this place</small>}</span></button>
      })}</div>
    </div>
  )
  return (
    <section className="sc" aria-label={`The ${noun}s of this reel`}>
      <h2>The {noun}s</h2>
      <p className="sc-hint">{HINT(shots)}</p>
      <p className="sr-only" id={`sc-how-${shots.edit_id}`}>The left and right arrow keys go along the {noun}s. The buttons after the row are about the {noun} that is chosen.</p>
      <ol ref={list} aria-label={`The ${noun}s, in order`} aria-describedby={`sc-how-${shots.edit_id}`} className={`sc-row${drag ? ' sc-row--drag' : ''}`} onPointerMove={pull} onPointerUp={drop} onPointerCancel={() => { start.current = null; setDrag(null) }}>
        {row.map((p, i) => {
          const s = all.get(p.window)!, was = p.place === null ? null : shots.cards[p.place], ms = lengthOf(p, shots.cards)
          // (the opening line is about the first picture: with another one there, it is another line)
          const written = shots.kind === 'music' || shots.kind === 'making' ? row[0].window === made[0].window ? was?.written : undefined : was?.written
          return (
            <li key={p.window} className={drag?.from === i ? 'sc-li--held' : i === wrong?.at ? 'sc-li--wrong' : drag?.to === i ? drag.to > drag.from ? 'sc-li--after' : 'sc-li--before' : undefined}>
              <button type="button" className="sc-card" aria-pressed={i === at} tabIndex={i === at ? 0 : -1} onClick={() => setOn(i)} onFocus={() => setOn(i)} onKeyDown={e => keys(e, i)} onPointerDown={e => grab(e, i, false)}
                aria-label={`${Noun} ${i + 1} of ${row.length}: ${s.what || 'no description'}${s.label ? `, ${s.label}` : ''}, ${ms === null ? 'new' : seconds(ms)}${was?.drop ? ', on the drop' : ''}${written ? `. Written here: ${written}` : ''}${i === wrong?.at ? wrong.short ? '. Too short for this place' : '. Too early here' : ''}`}>
                {s.url ? <img src={s.url} alt="" draggable={false} loading="lazy" /> : <span className="sc-nopic" />}
                <span className="sc-n">{i + 1}</span>
                <span className="sc-len">{ms === null ? 'New' : seconds(ms)}</span>
                <span className="sc-what">{s.what || 'No description'}</span>
                {s.label && <span className="sc-tag">{s.label}</span>}
              </button>
              {(was?.beats || was?.drop || written) && (
                <div className="sc-place" aria-hidden>
                  {was?.beats ? <span className="sc-beats">{Array.from({ length: Math.min(16, was.beats) }, (_, k) => <i key={k} />)}</span> : null}
                  {was?.drop && <span className="sc-drop">The drop</span>}
                  {written && <span>Written here: “{written}”</span>}
                </div>
              )}
              {!shots.locks?.move && !s.locks?.move && <span className="sc-grip" aria-hidden onPointerDown={e => grab(e, i, true)}>⠿</span>}
            </li>
          )
        })}
      </ol>
      {here && (
        <div className="sc-tools" role="group" aria-label={`${Noun} ${at + 1}, ${here.what || 'no description'}`}>
          {!shots.locks?.move && <button type="button" className="pe-btn pe-btn--edit" disabled={sending || (!here.locks?.move && nextFree(row, at, -1, find) < 0)} onClick={() => shift(at, nextFree(row, at, -1, find))}>← Earlier</button>}
          {!shots.locks?.move && <button type="button" className="pe-btn pe-btn--edit" disabled={sending || (!here.locks?.move && nextFree(row, at, 1, find) < 0)} onClick={() => shift(at, nextFree(row, at, 1, find))}>Later →</button>}
          {!shots.locks?.swap && <button type="button" className="pe-btn pe-btn--edit" disabled={sending} aria-expanded={picking === 'swap'} onClick={() => open('swap')}>Swap</button>}
          <button type="button" className="pe-btn pe-btn--edit" disabled={sending || row.length < 2} onClick={out}>Take out</button>
          {!shots.locks?.bring && <button type="button" className="pe-btn pe-btn--edit" disabled={sending} aria-expanded={picking === 'bring'} onClick={() => open('bring')}>Bring one in</button>}
        </div>
      )}
      {(shots.locks?.move || shots.locks?.swap) && <p className="sc-hint">{[shots.locks.move, shots.kind === 'steps' ? shots.locks.swap : ''].filter(Boolean).join(' ')}</p>}
      {picking && (
        <div ref={picker} className="sc-picker" onKeyDown={e => { if (e.key === 'Escape') { setPicking(null); focus(at) } }}>
          <div className="sc-picker-top"><b>{picking === 'swap' ? `In the place of ${noun} ${at + 1}` : shots.kind === 'steps' ? 'Bring a step back' : `After ${noun} ${at + 1}`}</b><button type="button" className="pe-btn pe-btn--edit" onClick={() => { setPicking(null); focus(at) }}>Close</button></div>
          {options('Taken out', back)}
          {options(shots.kind === 'dance' ? 'What else could be seen here' : 'Not used yet', fresh)}
          {!back.length && !fresh.length && <p className="sc-hint">Nothing else of yours can go here.</p>}
        </div>
      )}
      <p className="sr-only" role="status">{said}</p>
      {(error ?? wrong) && <p className="pe-failed" role="alert">{error ?? wrong!.text}</p>}
      {!error && wrong?.short && <div className="pe-actions">{fix ? <button type="button" className="pe-btn pe-btn--main sc-fix" onClick={() => change(fix.row, Math.min(at, fix.row.length - 1), `${fix.says}: done.`)}>{fix.says}</button> : <span className="sc-hint">Put it in a shorter place, or take another shot for this one.</span>}</div>}
      {changed && (
        <div className="pe-actions">
          <button type="button" className="pe-btn pe-btn--main sc-go" disabled={sending || !!wrong} onClick={send}>{sending ? 'Sending…' : 'Make the reel again'}</button>
          <button type="button" className="pe-btn pe-btn--edit" disabled={sending} onClick={undo}>Undo</button>
          <button type="button" className="pe-btn pe-btn--edit" disabled={sending} onClick={() => { setSteps([made]); setSaid('The row is as the reel is.'); setError(null); focus(0) }}>Start over</button>
        </div>
      )}
    </section>
  )
}
