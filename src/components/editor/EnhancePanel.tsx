'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Spinner } from '@/components/ui/spinner'
import { useConfirm } from './ConfirmDialog'
import { agree, askBeforeStep, askBeforeStrength, choiceNow, sameChoice, suggestedOf, type EnhanceChoice, type EnhanceStep, type EnhanceStrength } from '@/modules/editor/enhance'

/**
 * The panel of every enhancement tool (sound, video, colours): what is suggested for this clip on top with one button, everything the tool
 * can do below it, a question before anything that is not suggested, and the way back and forward through what was made.
 * It has no words of any one tool: they all come in as props.
 */
export interface EnhancePanelProps {
  /** The tool and the clip, e.g. "sound:<clip id>": what was agreed to is remembered for it until the page is loaded again */
  id: string
  /** The main button */
  action: string
  /** Every step, measured; null while the clip is being measured */
  steps: EnhanceStep[] | null
  /** Under the title while measuring */
  measuring: string
  /** Measuring did not work: what to say, and trying again */
  measureError?: string | null
  onMeasure: () => void
  /** How much of the clip needs it, and where, said before the press */
  where?: string | null
  /** Said on top when nothing is suggested */
  nothing: string
  strengths: EnhanceStrength[]
  suggestedStrength: string
  /** What the question says it can do: "It can change the feel and the sound." */
  risk: string
  /** What the clip has now (null: the original) */
  now: EnhanceChoice | null
  /** Why the same choice can be made again (the clip changed since), said under the versions. null: it cannot */
  again?: string | null
  /** What a press costs; null or 0: nothing is shown */
  price: number | null
  busy: boolean
  /** Working: the line that says on what */
  working: string | null
  onStop: () => void
  error: string | null
  onApply: (choice: EnhanceChoice) => void
  /** Whether this choice was made already (going back to it costs nothing) */
  made: (choice: EnhanceChoice) => boolean
  /** The versions made, oldest first, by what each did; at: which one the clip has (0: the original) */
  trail: { at: number; names: string[] }
  onGo: (at: number) => void
  /** "Back to the original sound" */
  original: string
  /** What the last press said (one that changed nothing says so here) */
  said?: string[]
  /** The before and after of this tool, shown when the clip has a version on */
  children?: ReactNode
}

const soft = 'rgb(var(--ed-fg) / 0.6)'
const quiet = { background: 'rgb(var(--ed-fg) / 0.06)', color: 'var(--ed-text)', boxShadow: 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.1)' }
const picked = { background: 'rgb(var(--ed-fg) / 0.14)', color: 'var(--ed-text)', boxShadow: 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.3)' }
const box = { background: 'rgb(var(--ed-fg) / 0.04)', boxShadow: 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.08)' }
const main = { background: '#c8ff00', color: '#000' }
const BIG = 'h-10 w-full flex items-center justify-center gap-2 rounded-lg text-[13px] font-bold transition-colors disabled:opacity-60'
const SMALL = 'h-9 px-2 rounded-lg text-[12.5px] font-semibold transition-colors disabled:opacity-40'
const HEAD = 'text-[13px] font-semibold'

export function EnhancePanel(p: EnhancePanelProps) {
  const { confirm, dialog } = useConfirm()
  // (what is picked below; null: as the clip is now)
  const [draft, setDraft] = useState<EnhanceChoice | null>(null)
  const is = choiceNow(p.now, p.suggestedStrength)
  const choice = draft ?? is
  const suggested = p.steps && suggestedOf(p.steps, p.suggestedStrength)
  const working = p.working != null
  const off = working || p.busy || !p.steps
  // (a press from the bottom of the panel: what it is doing and Stop, then what came of it with its before and after, are brought into view)
  const status = useRef<HTMLDivElement>(null), result = useRef<HTMLDivElement>(null)
  const came = p.said?.join('|') ?? '', was = useRef({ working, came })
  useEffect(() => {
    const w = was.current
    was.current = { working, came }
    if (working && !w.working) status.current?.scrollIntoView({ block: 'nearest' })
    else if ((w.working && !working) || (came && came !== w.came)) result.current?.scrollIntoView({ block: 'start' })
  }, [working, came])
  const cost = (c: EnhanceChoice) => (p.price && !p.made(c) ? ` · ${p.price} credit${p.price === 1 ? '' : 's'}` : '')
  const apply = (c: EnhanceChoice) => { setDraft(null); p.onApply(c) }
  const go = (at: number) => { setDraft(null); p.onGo(at) }

  const ask = (name: string, why: string | null, id: string, yes: () => void) => confirm({
    title: `${name} isn’t suggested for this clip`, body: [why, p.risk].filter(Boolean).join(' '), tone: 'warning', fit: true, confirmLabel: 'Do it anyway', cancelLabel: 'Keep the suggested',
  }, () => { agree(p.id, id); yes() })
  const pickStep = (s: EnhanceStep) => {
    const on = choice.steps.includes(s.id)
    const next = () => setDraft({ ...choice, steps: on ? choice.steps.filter(x => x !== s.id) : [...choice.steps, s.id] })
    const q = on ? null : askBeforeStep(p.id, s)
    if (q) ask(s.name, q.why, s.id, next); else next()
  }
  const pickStrength = (s: EnhanceStrength) => {
    const next = () => setDraft({ ...choice, strength: s.id })
    if (askBeforeStrength(p.id, p.strengths, p.suggestedStrength, s.id)) ask(s.name, null, `strength:${s.id}`, next); else next()
  }

  const hasSuggested = !!suggested?.steps.length, isSuggested = !p.again && sameChoice(p.now, suggested)
  const changed = (!!p.again || !sameChoice(choice, is)) && !(choice.steps.length === 0 && !p.now)
  const { at, names } = p.trail
  return (
    <div className="flex flex-col gap-4 p-4 min-h-0">
      {/* (over the whole page: inside the panel it is cut off at the panel's edge) */}
      {dialog && createPortal(dialog, document.body)}
      <section aria-label="Suggested for this clip" className="flex flex-col gap-2.5 p-3 rounded-xl" style={box}>
        <h3 className={HEAD} style={{ color: 'var(--ed-text)' }}>Suggested for this clip</h3>
        {!p.steps ? (
          p.measureError ? (
            <>
              <p role="alert" className="text-xs" style={{ color: '#f87171' }}>{p.measureError}</p>
              <button type="button" onClick={p.onMeasure} className={SMALL} style={quiet}>Try again</button>
            </>
          ) : <p role="status" className="flex items-center gap-2 text-xs" style={{ color: soft }}><Spinner size={14} /> {p.measuring}</p>
        ) : hasSuggested ? (
          <>
            <ul className="flex flex-col gap-2">
              {p.steps.filter(s => s.suggested).map(s => (
                <li key={s.id} className="text-[12.5px] leading-snug" style={{ color: 'var(--ed-text)' }}>{s.name}{s.why && <span className="block text-xs" style={{ color: soft }}>{s.why}</span>}</li>
              ))}
            </ul>
            {p.where && <p className="text-xs" style={{ color: 'var(--ed-text)' }}>{p.where}</p>}
            <button type="button" disabled={off || isSuggested} onClick={() => apply(suggested!)} className={BIG} style={isSuggested ? quiet : main}>
              {isSuggested ? 'Done' : <>{p.action}<span className="font-semibold">{cost(suggested!)}</span></>}
            </button>
          </>
        ) : <p className="text-[12.5px]" style={{ color: 'var(--ed-text)' }}>{p.nothing}</p>}
        {!!p.price && <p className="text-xs" style={{ color: soft }}>Credits aren’t returned if you undo.</p>}
      </section>

      <div ref={result} className="flex flex-col gap-4 scroll-mt-3 empty:hidden">
      <div ref={status} className="flex flex-col gap-2 empty:hidden">
      {working && (
        <div className="flex items-center gap-2">
          <Spinner size={14} />
          <p role="status" className="flex-1 text-xs" style={{ color: 'var(--ed-accent-text)' }}>{p.working} You can go on editing.</p>
          <button type="button" onClick={p.onStop} className={SMALL} style={quiet}>Stop</button>
        </div>
      )}
      {p.error && <p role="alert" className="text-xs" style={{ color: '#f87171' }}>{p.error}</p>}
      {!working && !!p.said?.length && <ul role="status" className="flex flex-col gap-1 text-[12.5px]" style={{ color: 'var(--ed-text)' }}>{p.said.map(s => <li key={s}>{s}</li>)}</ul>}
      </div>

      {names.length > 0 && (
        <section aria-label="Your changes" className="flex flex-col gap-2.5 p-3 rounded-xl" style={box}>
          <h3 className={HEAD} style={{ color: 'var(--ed-text)' }}>Your changes</h3>
          <p role="status" className="text-xs leading-snug" style={{ color: soft }}>{at ? `Change ${at} of ${names.length}: ${names[at - 1]}` : `The original, before ${names.length === 1 ? 'your change' : `your ${names.length} changes`}`}</p>
          {at > 0 && p.children}
          {at > 0 && p.again && <p className="text-xs" style={{ color: '#fbbf24' }}>{p.again}</p>}
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" disabled={p.busy || working || at === 0} onClick={() => go(at - 1)} className={SMALL} style={quiet}>Step back</button>
            <button type="button" disabled={p.busy || working || at === names.length} onClick={() => go(at + 1)} className={SMALL} style={quiet}>Step forward</button>
          </div>
          <button type="button" disabled={p.busy || working || at === 0} onClick={() => go(0)} className={SMALL} style={quiet}>{p.original}</button>
        </section>
      )}
      </div>

      {p.steps && (
        <section aria-label="Everything you can do" className="flex flex-col gap-2.5">
          <h3 className={HEAD} style={{ color: 'var(--ed-text)' }}>Everything you can do</h3>
          <ul className="flex flex-col">
            {p.steps.map(s => (
              <li key={s.id}>
                <label className="flex items-start gap-2.5 py-2 cursor-pointer text-[12.5px]" style={{ color: 'var(--ed-text)' }}>
                  <input type="checkbox" checked={choice.steps.includes(s.id)} disabled={off} onChange={() => pickStep(s)} aria-label={s.name} aria-describedby={`enh-${s.id}`} className="mt-0.5 h-4 w-4 shrink-0 accent-[#c8ff00]" />
                  <span>{s.name}{s.suggested && <span className="ml-1.5 text-[11px] font-semibold" style={{ color: 'var(--ed-accent-text)' }}>Suggested</span>}
                    <span id={`enh-${s.id}`} className="block text-xs" style={{ color: soft }}>{s.says}</span></span>
                </label>
              </li>
            ))}
          </ul>
          <div role="radiogroup" aria-label="Strength" className="grid grid-cols-3 gap-1.5">
            {p.strengths.map(s => (
              <button key={s.id} type="button" role="radio" aria-checked={choice.strength === s.id} disabled={off} onClick={() => pickStrength(s)} className={SMALL} style={choice.strength === s.id ? picked : quiet}>{s.name}</button>
            ))}
          </div>
          <p className="-mt-1 text-xs" style={{ color: soft }}>{p.strengths.find(s => s.id === choice.strength)?.says}</p>
          <button type="button" disabled={off || !changed} onClick={() => (choice.steps.length ? apply(choice) : go(0))} className={BIG} style={changed ? main : quiet}>
            {choice.steps.length || !p.now ? <>Apply{changed && <span className="font-semibold">{cost(choice)}</span>}</> : p.original}
          </button>
        </section>
      )}
    </div>
  )
}
