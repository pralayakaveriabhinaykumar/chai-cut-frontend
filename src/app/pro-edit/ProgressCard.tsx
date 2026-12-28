'use client'

// How far a pro edit is (user, 12 Dec 2026: "perfect % showing, not sudden jumps, and the user needs to know what is
// happening"). Every step the edit goes through, in plain words, with a tick and its time when done; the percentage is
// weighted by how long each step really takes (measured on QA edits, scaled to the video's length), moves on its own
// while a step runs, glides — never jumps, never goes back — and says about how long is left.
import { useEffect, useRef, useState } from 'react'

type Step = { id: string; match: RegExp; label: string; note: string; secs: (src: number) => number }

// (typical seconds from the QA edits of 12 Dec 2026: a 51 s Telugu set and a 2 min English video; src = the takes'
// length in seconds)
const ALL: Step[] = [
  { id: 'read', match: /^Reading your (video|\d+ takes)|^Reading the words/, label: 'Reading your videos', note: 'Downloading every take and reading each word that is said', secs: s => 5 + 0.1 * s },
  { id: 'watch', match: /^Watching/, label: 'Watching the footage', note: 'The light, the framing and the energy of every take', secs: s => 12 + 0.1 * s },
  { id: 'change', match: /^Reading your change/, label: 'Reading your change', note: 'Working out exactly what to change, keeping the rest', secs: () => 20 },
  // (a reel cut to music: worker src/jobs/montage_edit.ts)
  { id: 'clips', match: /^Reading your clips/, label: 'Looking through your clips', note: 'What happens in every shot, and how well it is filmed', secs: s => 15 + 0.2 * s },
  { id: 'best', match: /^Choosing the best moments/, label: 'Choosing the best moments', note: 'The song, the order and the big moment', secs: () => 60 },
  { id: 'close', match: /^Looking closely/, label: 'Looking closely', note: 'Every chosen shot, picture by picture', secs: () => 40 },
  { id: 'together', match: /^Putting it together/, label: 'Putting it together', note: 'Colours, titles, speed, sound and the final video', secs: () => 180 },
  { id: 'story', match: /^Picking the best parts/, label: 'Picking the best parts', note: 'The best take of every line, in the order you said them', secs: s => 8 + 0.1 * s },
  { id: 'cut', match: /^Cutting it together/, label: 'Cutting it together', note: 'Joining the pieces and trimming the pauses', secs: () => 8 },
  { id: 'apply', match: /^Applying your edits/, label: 'Putting in your edits', note: 'Exactly what you typed: captions, cards, B-roll, music, end card', secs: () => 5 },
  { id: 'look', match: /^Designing the (new )?look/, label: 'Designing the look', note: 'Colours, fonts and the style of the graphics', secs: () => 9 },
  { id: 'design', match: /^Designing the titles/, label: 'Writing titles, captions and graphics', note: 'What appears on screen, and when', secs: s => 15 + 0.1 * s },
  { id: 'broll', match: /^Planning the B-roll/, label: 'Planning the B-roll', note: 'Cutaways that show what you are talking about', secs: () => 15 },
  { id: 'direct', match: /^Directing/, label: 'Directing zooms, cuts and sound', note: 'Punch-ins, transitions, music and sound effects', secs: () => 8 },
  { id: 'visuals', match: /^Generating the visuals/, label: 'Making the visuals', note: 'Drawing every graphic, making the pictures and the music', secs: s => 280 + 0.7 * s },
  { id: 'render', match: /^Rendering/, label: 'Rendering', note: 'Putting it all together in full quality', secs: s => 20 + 1.8 * s },
  { id: 'check', match: /^Checking every frame/, label: 'Checking every frame', note: 'Looking for anything off, and fixing it', secs: s => 15 + 0.25 * s },
  { id: 'final', match: /^Final render/, label: 'Final render', note: 'The finished video with the fixes', secs: s => 10 + 5.5 * s },
]
const FLOWS: Record<'new' | 'change' | 'manual', string[]> = {
  new: ['read', 'watch', 'story', 'cut', 'look', 'design', 'broll', 'direct', 'visuals', 'render', 'check', 'final'],
  change: ['read', 'change', 'cut', 'visuals', 'render'],
  manual: ['read', 'cut', 'apply', 'visuals', 'render'],
}
const REEL = ['read', 'clips', 'best', 'close', 'together'], REEL_CHANGE = ['change', 'best', 'close', 'together']
/** The steps to show: a reel cut to music has its own, known once it has started one of them */
export const flowOf = (flow: 'new' | 'change' | 'manual', seen: string[]) => seen.some(s => ['clips', 'best', 'close', 'together'].includes(s)) ? flow === 'change' ? REEL_CHANGE : REEL : FLOWS[flow]
const byId = new Map(ALL.map(s => [s.id, s]))
const order = new Map(ALL.map((s, i) => [s.id, i]))
const stepOf = (text: string) => ALL.find(s => s.match.test(text))?.id ?? null

const clock = (sec: number) => { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const left = (sec: number) => sec < 50 ? 'less than a minute left' : `about ${Math.round(sec / 60)} min left`

export function ProgressCard({ status, stage, history, createdAt, sourceS, flow, reference }: {
  status: 'queued' | 'running'; stage: string | null; history: { text: string; at: string }[]; createdAt: string; sourceS: number
  flow: 'new' | 'change' | 'manual'; reference?: string | null
}) {
  const [now, setNow] = useState(() => Date.now())
  const [shown, setShown] = useState(0)
  const target = useRef(0)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t) }, [])

  const src = Math.max(10, sourceS || 60)
  // the steps of this kind of edit, plus any step the edit really went through that the plan did not expect (in order)
  const seen = [...new Set(history.map(h => stepOf(h.text)).filter(Boolean) as string[])]
  const ids = [...new Set([...flowOf(flow, seen), ...seen])].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
  const typical = (id: string) => byId.get(id)!.secs(src)
  const total = ids.reduce((a, id) => a + typical(id), 0)
  // where it is: the last step started (a step the edit skipped counts as done)
  const startedAt = new Map<string, number>()
  for (const h of history) { const id = stepOf(h.text); if (id && !startedAt.has(id)) startedAt.set(id, Date.parse(h.at)) }
  const current = status === 'running' ? (stepOf(stage ?? '') ?? seen[seen.length - 1] ?? ids[0]) : null
  const ci = current ? ids.indexOf(current) : -1
  const curStart = current ? (startedAt.get(current) ?? now) : now
  const inStep = Math.max(0, (now - curStart) / 1000)

  // the target: the typical time of the steps done, and how far into this one (its typical time scaled 0–85 %, then
  // creeping on towards 97 % if it runs long — the bar always moves, never past the step)
  const doneW = ids.slice(0, Math.max(0, ci)).reduce((a, id) => a + typical(id), 0)
  let frac = 0
  if (current) {
    const r = inStep / typical(current)
    frac = r < 1 ? 0.85 * r : 0.85 + 0.12 * (1 - Math.exp(-(r - 1)))
  }
  const queuedFor = (now - Date.parse(createdAt)) / 1000
  target.current = status === 'queued' ? Math.min(1.5, 0.3 + queuedFor / 60) : Math.min(99, Math.max(1.5, ((doneW + frac * (current ? typical(current) : 0)) / total) * 100))
  // (the number glides to the target, and never goes back)
  // (opening the page: it starts where the edit is, no climb from 0)
  useEffect(() => { setShown(v => v === 0 ? target.current : Math.max(v, v + (target.current - v) * 0.18)) }, [now])

  const remaining = Math.max(0, (current ? Math.max(typical(current) - inStep, typical(current) * 0.1) : 0) + ids.slice(ci + 1).reduce((a, id) => a + typical(id), 0))
  const slow = current ? inStep > typical(current) * 1.4 + 20 : false
  const elapsed = (now - Date.parse(createdAt)) / 1000

  return (
    <div className="pc" role="status" aria-live="polite">
      <div className="pc-top">
        <span className="pc-pct">{Math.floor(shown)}<small>%</small></span>
        <div className="pc-top-text">
          <b>{status === 'queued' ? 'Waiting for an editor to be free…' : byId.get(current ?? '')?.label ?? stage ?? 'Working…'}</b>
          <span>{status === 'queued' ? 'Your edit starts in a moment' : slow ? 'This step is taking a little longer than usual' : left(remaining)} · {clock(elapsed)} so far</span>
        </div>
      </div>
      <div className="pc-bar"><div style={{ width: `${shown}%` }} /></div>
      <ol className="pc-steps">
        {ids.map((id, i) => {
          const st = byId.get(id)!
          const state = status === 'queued' ? 'todo' : i < ci ? 'done' : i === ci ? 'now' : 'todo'
          const next = ids.slice(i + 1).map(n => startedAt.get(n)).find(Boolean)
          const took = state === 'done' && startedAt.has(id) && next ? (next - startedAt.get(id)!) / 1000 : null
          const note = id === 'watch' && reference ? `${st.note} — and your reference reel's style` : id === 'look' && reference ? 'Copying the colours, fonts and captions of your reference reel' : st.note
          return (
            <li key={id} className={`pc-step pc-step--${state}`}>
              <span className="pc-ic" aria-hidden>{state === 'done' ? '✓' : state === 'now' ? <i className="pc-spin" /> : ''}</span>
              <span className="pc-lab">{st.label}{state === 'now' && <em>{note}</em>}</span>
              <span className="pc-t">{state === 'done' ? (took !== null ? clock(took) : '') : state === 'now' ? clock(inStep) : ''}</span>
            </li>
          )
        })}
      </ol>
      <p className="pc-foot">{flow === 'new' ? 'You can leave this page — the edit keeps going and will be here when you come back.' : 'You can leave this page — it keeps going.'}</p>
    </div>
  )
}
