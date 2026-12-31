'use client'

// What the worker saw in the clips, the edit it would make, and at most three questions. The edit starts with the button:
// as proposed, or with what was tapped. The defaults are already in the proposal, so nothing has to be answered.
import { asksNow } from './whoPick'
import { useEffect, useState, type ReactElement, type RefObject } from 'react'
import { HighlightQuestion } from './HighlightQuestion'
import { CannotList, PartsList, holdsNow, secondsOf } from './PlanMore'
import { MusicPart, songWaits, type SongDesk } from './MusicPart'
import { SameShot } from './SameShot'
import { WhoQuestion, pickedBefore } from './WhoQuestion'
import { AddReel } from './AddReel'
import type { ChatBrief } from '@/server/services/proEditChat'

export function BriefCard({ chatId, brief, round, tapped, desk, onStarted }: { /** Their song, for the Music part (SONG_PICKS) */ desk?: SongDesk; chatId: string; brief: ChatBrief | null; /** Which plan it is, when it was made again */ round?: number; /** What is tapped, for a message typed under the card ("ok" starts the edit with it) */ tapped?: RefObject<object | null>; onStarted: () => void }) {
  const [choices, setChoices] = useState((): Record<string, number | number[]> => { const q = brief?.questions.find(q => q.id === 'main'), was = q && pickedBefore(q); return was === undefined ? {} : { main: was } })
  const [fixes, setFixes] = useState<Record<string, string>>({})
  const [names, setNames] = useState<Record<string, string>>({})
  // (what to highlight: null until it is touched)
  const [lit, setLit] = useState<string[] | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // (PLAN_MORE=on: the parts still in it, in their order; null as they were)
  const more = brief?.more, now = more && holdsNow(more, choices), [kept, setKept] = useState<string[] | null>(null)
  const touched = Object.keys(choices).length + Object.keys(fixes).length > 0 || lit !== null || !!(kept && now?.list)

  // (their own song is in: none of ours is chosen, whatever was tapped before)
  const music = desk && brief?.music
  // (the song of their reference reel: a yes leaves nothing to choose of ours, their own song settles both)
  const reel = music?.song ? undefined : brief?.questions.find(q => q.id === 'ref_song'), reels = !!reel && ([choices.ref_song].flat()[0] ?? reel.guess) === 0
  const over = [...(music?.song || reels ? ['song'] : []), ...(music?.song ? ['ref_song'] : [])], picked = over.length ? Object.fromEntries(Object.entries(choices).filter(([q]) => !over.includes(q))) : choices
  const sound = reel && brief?.ref_song ? reels ? brief.ref_song.with : brief.ref_song.without || 'Another song' : undefined
  // (a question that is not on the card now is not answered)
  const shown = (brief?.questions ?? []).filter(q => asksNow(q, brief!.questions, choices)), sent = Object.fromEntries(Object.entries(picked).filter(([id]) => shown.some(q => q.id === id)))
  const body = { ...(round ? { round } : {}), choices: sent, ...(lit ? { highlight: lit } : {}), names, fixes: Object.entries(fixes).map(([shot, value]) => ({ shot, value, field: brief?.seen.find(s => s.shot === shot)?.doubt?.field })), ...(kept && now?.list ? { parts: kept } : {}) }
  useEffect(() => { if (!tapped) return; tapped.current = body; return () => { tapped.current = null } })
  // (what was said of their song is over once it is in, or off)
  useEffect(() => { setError(null) }, [desk?.song?.phase])
  async function go() {
    const wait = music ? songWaits(desk.song) : null
    if (wait) { setError(wait); return }
    setSending(true); setError(null)
    const res = await fetch(`/api/pro-edit/${chatId}/brief`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    if (res?.ok) { onStarted(); return }
    // (another plan is there, or being made: that one is shown)
    if (round !== undefined && res?.status === 409) onStarted()
    setError((await res?.json().catch(() => null))?.error ?? 'Could not start. Try again.'); setSending(false)
  }
  // (they asked for one person and did not say whom: it is not started before a face is tapped)
  const open = brief?.questions.find(q => q.must && choices[q.id] === undefined)
  const button = (label: string) => (
    <div className="br-go">
      <button type="button" className="pe-btn pe-btn--main" disabled={sending || !!open} onClick={go} data-brief-go>{sending ? 'Starting…' : label}</button>
      {open && <span className="pe-meta" data-brief-open>Tap your answer first: {open.ask}</span>}
      {error && <span className="pe-failed" role="alert">{error}</span>}
    </div>
  )
  if (!brief) return <><p className="pe-reply">I couldn’t look through your clips first. I can still make the edit from what you typed.</p>{button('Make the edit')}</>

  // (the question about the library's songs stands in the Music part, the last thing before the button)
  const withMusic = (qs: ReactElement[]) => {
    if (!music) return over.length ? qs.filter(q => !over.includes(q.key as string)) : qs
    const ours = brief.questions.find(q => q.id === 'song'), tap = [choices.song].flat()[0]
    return <>{qs.filter(q => q.key !== 'song' && q.key !== 'ref_song')}<MusicPart chatId={chatId} round={round} music={music} desk={desk} disabled={sending} reel={reel && qs.find(q => q.key === 'ref_song')} reels={reels} sound={sound} library={reels ? undefined : qs.find(q => q.key === 'song')} chosen={!reels && tap !== undefined && tap !== ours?.guess ? ours?.choices[tap]?.say : undefined} /></>
  }

  const addReel = <AddReel key="add-reel" chatId={chatId} round={round} which={brief.ref_ask === 'which'} disabled={sending} onAdded={onStarted} />
  const shots = brief.seen.length + brief.more_shots, unsure = brief.seen.filter(s => s.doubt).length
  const seen = (
    <>
      <ul className="br-seen">
        {brief.seen.map(s => (
          <li key={s.shot}>
            {s.url ? <img src={s.url} alt="" loading="lazy" /> : <span className="br-nopic" />}
            <p>{s.line}</p>
            {s.doubt && (
              <div className="br-doubt" role="group" aria-label={`Not sure about: ${s.line}`}>
                <span>{s.doubt.field === 'place' ? 'Not sure where this is' : 'Not sure what happens here'}</span>
                {[s.doubt.is, ...s.doubt.near].map(v => (
                  <button key={v} type="button" aria-pressed={fixes[s.shot] === v} onClick={() => setFixes(f => ({ ...f, [s.shot]: v }))}>{v}</button>
                ))}
                <select aria-label="Something else" value={fixes[s.shot] && ![s.doubt.is, ...s.doubt.near].includes(fixes[s.shot]) ? fixes[s.shot] : ''}
                  onChange={e => { const v = e.target.value; if (v) setFixes(f => ({ ...f, [s.shot]: v })) }}>
                  <option value="">Something else</option>
                  {s.doubt.options.filter(v => v !== s.doubt!.is && !s.doubt!.near.includes(v)).map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
            )}
          </li>
        ))}
      </ul>
      {brief.more_shots > 0 && <p className="pe-meta">and {brief.more_shots} more {brief.more_shots === 1 ? 'shot' : 'shots'}</p>}
    </>
  )

  return (
    <div className="br">
      <p className="pe-reply">{brief.understood}</p>
      {/* (first: Go is always in reach, and may be pressed before the end is seen) */}
      {now && <CannotList items={now.cannot} />}
      {brief.seen.length > 0 && (
        <section aria-label="What I saw">
          {/* (the moments to highlight are pictures of the same shots: these are closed then, and a tap away) */}
          {brief.questions.some(q => q.id === 'highlight') ? (
            <details className="br-saw">
              <summary><h2>What I saw</h2><span>{shots === 1 ? '1 shot' : `${shots} shots`}{unsure > 0 && `, not sure about ${unsure}`}</span></summary>
              {seen}
            </details>
          ) : <><h2>What I saw</h2>{seen}</>}
          {brief.notes.map(n => <p key={n} className="br-note">{n}</p>)}
        </section>
      )}
      {brief.says.length > 0 && <section aria-label="The edit I’d make">
        <h2>The edit I’d make</h2>
        <dl className="br-plan">{brief.says.filter(s => !music || s.label !== 'Music').map(s => <div key={s.label}><dt>{s.label}</dt><dd>{kept && now?.list && s.label === 'Length' ? `About ${secondsOf(more!.parts, kept)} seconds` : s.label === 'Music' && sound ? sound : s.text}</dd></div>)}</dl>
      </section>}
      {now?.list && <PartsList parts={more!.parts} out={more!.out} kept={kept ?? more!.parts.map(p => p.id)} onKept={setKept} disabled={sending} />}
      {brief.ref_ask === 'missing' && addReel}
      {withMusic(shown.flatMap(q => [q.id === 'same' ? <SameShot key={q.id} q={q} chosen={[choices[q.id]].flat()[0]} onChoose={i => setChoices(v => ({ ...v, [q.id]: i }))} /> : q.id === 'highlight' ? <HighlightQuestion key={q.id} q={q} picked={lit ?? q.picked ?? []} onPicked={setLit} disabled={sending} /> : q.choices.some(c => c.person) ? (
        <WhoQuestion key={q.id} q={q} value={choices[q.id]} names={names} onName={(p, name) => setNames(v => ({ ...v, [p]: name }))} remembered={brief.remembered} disabled={sending}
          onValue={on => setChoices(({ [q.id]: _, ...v }) => on === undefined ? v : { ...v, [q.id]: on })} />
      ) : (
        <fieldset key={q.id} className="br-q" data-brief-question={q.id}>
          <legend>{q.ask}</legend>
          {q.why && <p>{q.why}</p>}
          <div className="br-choices">
            {q.choices.map((c, i) => {
              const on = (choices[q.id] ?? (q.must ? -1 : q.guess)) === i
              return (
                <div key={i} className={`br-choice${on ? ' br-choice--on' : ''}`}>
                  <label>
                    <input type="radio" name={q.id} checked={on} onClick={() => setChoices(v => ({ ...v, [q.id]: i }))} onChange={() => setChoices(v => ({ ...v, [q.id]: i }))} />
                    <span>{c.say}{i === q.guess && !q.must && q.id !== 'ref_song' && <em>{q.said ? 'as you said' : 'my pick'}</em>}{c.does && <small>{c.does}</small>}</span>
                  </label>
                  {q.id === 'ref_which' && c.url && <img className="rs-pic" src={c.url} alt="" loading="lazy" />}
                  {c.song_url && <audio controls preload="none" src={c.song_url} aria-label={q.id === 'ref_song' ? 'Listen to the sound of your reference reel' : `Listen to ${c.say}`} onPlay={e => { document.querySelectorAll('.br audio').forEach(a => { if (a !== e.currentTarget) (a as HTMLAudioElement).pause() }) }} />}
                </div>
              )
            })}
          </div>
        </fieldset>
      ), ...(q.id === 'ref_which' ? [addReel] : [])]))}
      {button(brief.ref_ask === 'missing' ? 'Go on without the reel' : touched || open || !brief.says.length ? 'Make the edit' : 'Go with your plan')}
    </div>
  )
}
