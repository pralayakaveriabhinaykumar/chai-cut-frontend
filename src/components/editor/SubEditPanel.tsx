'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { askConfirm } from '@/components/notices/store'
import { useFaceAt } from '@/modules/clips/thumbs'
import { useEditorStore } from '@/modules/editor/store'
import { useMediaStore } from '@/modules/media/store'
import {
  CUTAWAY_MS, cantPlan, cutawayFor, framingKey, label, planAhead, planFor, planInto, planMade, problemsLeft, replaceable, shotIn,
  useSubEditStore, withDefaults,
  type AutoReason, type CastPerson, type PlanResult, type ReadingSummary, type SubEditOptions, type SubEditSaved,
} from '@/modules/editor/subedit'
import { CANT_READ_MESSAGE, cantRead } from '@/modules/subeditReader/probe'
import { DeviceReadError, readOnDevice, sendReading, type ReaderSetup } from '@/modules/subeditReader/client'

// ── Sub-edit: the iPhone app's Sub-edit, in the editor ────────────────────────
// Finds everyone in the clip and who is talking, and frames it: one person full screen, two in a split with the
// talker on top, three in a trio with the talker in the middle, following them as they move, cutting to people as
// they react. The worker reads the clip once (about a minute per minute of clip) and keeps the reading; every choice
// here is planned again from it on our server (the planner never runs in the browser: modules/editor/subedit.ts
// planFor), laid into the clip as one step, and Undo takes it back.
// The panel and its words are Raj's (mobileR src/editor/panels/SubEditPanel.tsx), for a mouse instead of a finger.

interface Props {
  clipId: string
  /** The clip's video (the people's faces are cut from it) */
  videoUrl: string | null
  mainVideoId: string | null
  /** The clip's stretch of its video as saved (the editor's own, when its ends were dragged, is in the store) */
  savedRange: [number, number]
  /** The playhead in the video's own time (ms): the shot under it */
  srcMs: number
  /** Stop playback (before the clip changes) */
  pause: () => void
}

interface Reading { saved: SubEditSaved | null; read: ReadingSummary | null }
type JobStatus = 'none' | 'queued' | 'processing' | 'done' | 'failed' | 'stopped'
interface Job { status: JobStatus; error: string | null; estimate: number | null; startedAt: number | null; ahead: number | null; device?: DeviceStep }
/** The clip read on this computer (Job 2): getting the reader ready (the first time), reading, sending */
interface DeviceStep { stage: 'models' | 'reading' | 'sending'; fraction: number }

// Where Sub-edit reads the clip: 'device' (this computer; owner's decision 28 Dec 2026) or the worker (until the
// device reader is switched on everywhere: NEXT_PUBLIC_SUBEDIT_READER)
const ON_DEVICE = process.env.NEXT_PUBLIC_SUBEDIT_READER === 'device'
/** The editing copy's codec as the worker makes it (backend proxyArgs: H.264 High), for the device check */
const COPY_CODEC = 'avc1.640028'

// The reading of each clip opened, kept while the editor is open (reopening the panel needs no new download)
const readings = new Map<string, Reading>()
/** Keeps a clip's reading as if it had been loaded (the panel's tests) */
export function keepReading(clipId: string, r: Reading) { readings.set(clipId, r) }

const muted = 'rgb(var(--ed-fg) / 0.55)'
const dim = 'rgb(var(--ed-fg) / 0.42)'
const STYLES: { value: NonNullable<SubEditOptions['style']>; label: string }[] = [{ value: 'film', label: 'Film · vlog' }, { value: 'podcast', label: 'Podcast' }, { value: 'auto', label: 'Auto' }]
const REASON: Record<AutoReason, string> = { hands: 'namaste', raised: 'hand up', crowd: 'crowd', turn: 'turned to' }
const CUT_LENGTHS = [800, 1200, 1600, 2000]
/** 75 400 → "1:15.4" (a moment of the video) */
const clock = (ms: number) => { const s = Math.max(0, ms / 1000); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` }
/** "45 s" / "1 min 20 s" */
const about = (ms: number) => { const s = ms < 30_000 ? Math.max(1, Math.round(ms / 1000)) : Math.round(ms / 5000) * 5; return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` }

export function SubEditPanel({ clipId, videoUrl, mainVideoId, savedRange, srcMs, pause }: Props) {
  const options = useSubEditStore(st => st.options)
  const segments = useEditorStore(st => st.segments)
  const clipRange = useEditorStore(st => st.clipRange)
  const range: [number, number] = clipRange ?? savedRange
  const [reading, setReading] = useState<Reading | null>(() => readings.get(clipId) ?? null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [job, setJob] = useState<Job>({ status: 'none', error: null, estimate: null, startedAt: null, ahead: null })
  const [style, setStyle] = useState<NonNullable<SubEditOptions['style']>>(options?.style ?? 'auto')
  const [merging, setMerging] = useState<number | 'first' | null>(null)
  const [byHand, setByHand] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  // A plan asked of the server and not back yet (the panel says so after a moment)
  const [planning, setPlanning] = useState(false)
  // The framing as Sub-edit last laid it (a later change by hand is asked about before planning over it)
  const lastKeyRef = useRef<string | null>(null)
  // The newest plan asked for: an older answer that comes back later is not laid over it
  const askRef = useRef(0)
  // A reading asked for here: when it's done, the clip is planned with it, with these choices
  const planWhenReadRef = useRef<SubEditOptions | null>(null)
  const cast = reading?.read ?? null
  const blocked = cantPlan(segments, cast, range)
  const applied = !!options && !!cast
  // The plan of the choices as they are (the check line, the shot under the playhead): from the server, kept
  const [plan, setPlan] = useState<{ options: SubEditOptions; range: [number, number]; result: PlanResult } | null>(() =>
    options && cast ? (r => (r ? { options, range, result: r } : null))(planMade(clipId, range, options)) : null)
  const busy = job.status === 'queued' || job.status === 'processing'

  // ── The reading ──
  const load = useCallback(async (fresh = false): Promise<Reading | null> => {
    if (!fresh && readings.has(clipId)) { const r = readings.get(clipId)!; setReading(r); return r }
    try {
      const res = await fetch(`/api/clips/${clipId}/subedit`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      const r = await res.json() as Reading
      readings.set(clipId, r)
      setReading(r); setLoadFailed(false)
      return r
    } catch { setLoadFailed(true); return null }
  }, [clipId])
  useEffect(() => { void load() }, [load])

  // ── The worker's reading: start, follow, stop ──
  const url = `/api/clips/${clipId}/subjects/auto`
  const jobRef = useRef(job.status)
  const check = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json() as { status: JobStatus; error: string | null; elapsed_ms: number | null; ahead: number | null; estimate_ms: number }
      const was = jobRef.current
      jobRef.current = d.status
      setJob({ status: d.status, error: d.status === 'failed' ? d.error : null, estimate: d.estimate_ms, ahead: d.ahead, startedAt: d.elapsed_ms !== null ? Date.now() - d.elapsed_ms : null })
      if ((was === 'queued' || was === 'processing') && d.status === 'done') void readingDone()
    } catch { /* offline for a moment: the next check */ }
  }, [url]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void check() }, [check])
  useEffect(() => {
    // (a reading on this computer reports its own progress: nothing to ask the server)
    if (!busy || job.device) return
    const id = setInterval(() => { void check() }, 3000)
    return () => clearInterval(id)
  }, [busy, check, job.device])

  async function readingDone() {
    const r = await load(true)
    const choices = planWhenReadRef.current
    if (!choices) return
    planWhenReadRef.current = null
    if (!r?.read) { setNotice('The clip was read, but its reading couldn’t be loaded. Open Sub-edit again.'); return }
    // (asked about hand framing before the reading started)
    apply(r.read, choices, false, true)
  }

  /** Read the clip (on this computer, or on the worker): credits as the clip board's Sub-edit, asked first when it costs */
  async function startReading(choices: SubEditOptions, pay = false): Promise<void> {
    if (ON_DEVICE) return readHere(choices, pay)
    setNotice(null); setStarting(true)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pay, read_only: true, style: choices.style ?? 'auto' }) })
      const d = await res.json().catch(() => ({}))
      if (res.status === 402 && d.code === 'subjects_cost') {
        setStarting(false)
        if (await askConfirm({ title: 'Sub-edit this clip?', body: d.error, confirmLabel: 'Continue', tone: 'warning' })) await startReading(choices, true)
        return
      }
      if (!res.ok) { setJob(j => ({ ...j, status: 'failed', error: d.error ?? 'Sub-edit could not start. Try again.' })); return }
      planWhenReadRef.current = choices
      jobRef.current = d.status ?? 'queued'
      setJob({ status: d.status ?? 'queued', error: null, estimate: d.estimate_ms ?? null, ahead: typeof d.ahead === 'number' ? d.ahead : null, startedAt: typeof d.elapsed_ms === 'number' ? Date.now() - d.elapsed_ms : null })
    } catch {
      setJob(j => ({ ...j, status: 'failed', error: 'Sub-edit could not start. Check the connection and try again.' }))
    } finally { setStarting(false) }
  }
  // ── The clip read on this computer (Job 2): the reading only goes to the server, which checks it and plans ──
  const deviceRef = useRef<AbortController | null>(null)
  async function readHere(choices: SubEditOptions, pay: boolean): Promise<void> {
    setNotice(null); setStarting(true)
    const why = await cantRead(COPY_CODEC, 1920, 1080)
    if (why) { setStarting(false); setNotice(CANT_READ_MESSAGE[why]); return }
    let ask: Response
    try {
      ask = await fetch(`/api/clips/${clipId}/subedit/reading`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ check: true, pay }) })
    } catch { setStarting(false); setJob(j => ({ ...j, status: 'failed', error: 'Sub-edit could not start. Check the connection and try again.' })); return }
    const d = await ask.json().catch(() => ({}))
    if (ask.status === 402 && d.code === 'subjects_cost') {
      setStarting(false)
      if (await askConfirm({ title: 'Sub-edit this clip?', body: d.error, confirmLabel: 'Continue', tone: 'warning' })) await readHere(choices, true)
      return
    }
    if (!ask.ok || !d.video) { setStarting(false); setJob(j => ({ ...j, status: 'failed', error: d.error ?? 'This clip’s video isn’t ready to read yet. Try again in a minute.' })); return }
    const setup = await fetch('/api/subedit/reader', { cache: 'no-store' }).then(r => (r.ok ? r.json() as Promise<ReaderSetup> : null)).catch(() => null)
    if (!setup) { setStarting(false); setJob(j => ({ ...j, status: 'failed', error: 'Sub-edit could not start. Check the connection and try again.' })); return }
    const stop = new AbortController()
    deviceRef.current = stop
    setStarting(false)
    jobRef.current = 'processing'
    setJob({ status: 'processing', error: null, estimate: null, startedAt: Date.now(), ahead: null, device: { stage: 'models', fraction: 0 } })
    try {
      const { cast } = await readOnDevice(setup, { url: d.video.url, size: d.video.size }, d.startMs, d.endMs,
        p => setJob(j => (j.device ? { ...j, device: { stage: p.stage, fraction: p.fraction } } : j)), stop.signal)
      setJob(j => ({ ...j, device: { stage: 'sending', fraction: 1 } }))
      const res = await sendReading(clipId, cast, pay || d.credits === 0)
      const got = await res.json().catch(() => ({}))
      if (!res.ok) throw new DeviceReadError(got.error ?? 'Sub-edit didn’t work this time. Try again.')
      readings.set(clipId, got as Reading)
      setReading(got as Reading)
      jobRef.current = 'done'
      setJob({ status: 'done', error: null, estimate: null, startedAt: null, ahead: null })
      if (!(got as Reading).read) { setNotice('The clip was read, but its reading couldn’t be loaded. Open Sub-edit again.'); return }
      apply((got as Reading).read!, choices, false, true)
    } catch (e) {
      const cancelled = e instanceof DeviceReadError && e.cancelled
      jobRef.current = cancelled ? 'stopped' : 'failed'
      setJob({ status: cancelled ? 'stopped' : 'failed', error: cancelled ? null : (e instanceof DeviceReadError && /people|reading/i.test(e.message) ? e.message : 'Sub-edit didn’t work this time. Try again.'), estimate: null, startedAt: null, ahead: null })
    } finally {
      deviceRef.current = null
    }
  }

  async function stopReading() {
    if (deviceRef.current) { deviceRef.current.abort(); return }
    planWhenReadRef.current = null
    jobRef.current = 'stopped'
    setJob(j => ({ ...j, status: 'stopped' }))
    try { if (!(await fetch(url, { method: 'DELETE' })).ok) throw new Error() } catch { setNotice('Sub-edit could not be stopped. Try again.'); void check() }
  }

  // ── Planning ──
  /** The main video's framing was changed by hand since Sub-edit last laid it (or, before any Sub-edit, it has framing of its own) */
  async function handChanged(c: ReadingSummary | null): Promise<boolean> {
    const st = useEditorStore.getState()
    const now = framingKey(st.segments, st.keyframes, mainVideoId)
    if (lastKeyRef.current === now) return false
    const opts = useSubEditStore.getState().options
    if (!opts) {
      const own = st.segments.filter(s => replaceable(s, mainVideoId))
      return own.length > 1 || own.some(s => s.layout !== 'vertical' || s.crop_boxes.some(b => (st.keyframes[b.id]?.length ?? 0) > 1))
    }
    if (!c) return false
    // (planned with the choices it has: the same framing means nothing was changed by hand — an Undo, say)
    const r = st.clipRange ?? savedRange
    if (cantPlan(st.segments, c, r)) return true
    let p: PlanResult
    try { p = await planFor(clipId, r, opts) } catch { return true }
    const later = useEditorStore.getState()
    const again = planInto({ segments: later.segments, keyframes: later.keyframes, trims: later.trims, range: r, mainVideoId, plan: p })
    const same = framingKey(again.segments, again.keyframes, mainVideoId) === framingKey(later.segments, later.keyframes, mainVideoId)
    if (same) lastKeyRef.current = now
    return !same
  }
  async function overHand(c: ReadingSummary | null): Promise<boolean> {
    if (!(await handChanged(c))) return true
    return askConfirm({
      title: 'Replace your framing?',
      body: useSubEditStore.getState().options
        ? 'You moved boxes or changed layouts by hand. Sub-edit will plan the whole clip again and those changes will go (Undo brings them back).'
        : 'This clip already has framing of its own (layouts or moving boxes). Sub-edit will frame the whole clip and replace it (Undo brings it back).',
      confirmLabel: 'Replace', cancelLabel: 'Keep mine', tone: 'warning',
    })
  }

  /** Has the server plan the clip with these choices and lays the plan (one undo step, with the choices) */
  function apply(c: ReadingSummary, opts: SubEditOptions, ask = true, ahead = false): void {
    const go = async () => {
      const st = useEditorStore.getState()
      const r = st.clipRange ?? savedRange
      const why = cantPlan(st.segments, c, r)
      if (why) { setNotice(why); return }
      const turn = ++askRef.current
      // (a plan already made is laid at once; a new one says "Planning…" if it takes more than a moment)
      const slow = setTimeout(() => { if (askRef.current === turn) setPlanning(true) }, 150)
      let p: PlanResult
      try { p = await planFor(clipId, r, opts) } catch (e) {
        if (askRef.current === turn) setNotice(e instanceof Error ? e.message : 'Sub-edit couldn’t plan this just now. Try again.')
        return
      } finally {
        clearTimeout(slow)
        if (askRef.current === turn) setPlanning(false)
      }
      // (a newer choice was made meanwhile: that one is laid, not this)
      if (askRef.current !== turn) return
      const now = useEditorStore.getState()
      const r2 = now.clipRange ?? savedRange
      if (r2[0] !== r[0] || r2[1] !== r[1]) { void go(); return }
      pause()
      const out = planInto({ segments: now.segments, keyframes: now.keyframes, trims: now.trims, range: r, mainVideoId, plan: p })
      const gone = new Set(out.gone)
      useEditorStore.setState({ segments: out.segments, keyframes: out.keyframes, activeSegmentId: null, activeBoxId: null })
      const tr = useMediaStore.getState().transitions
      if (tr.some(t => gone.has(t.after_segment_id))) useMediaStore.setState({ transitions: tr.filter(t => !gone.has(t.after_segment_id)) })
      useSubEditStore.setState({ options: opts })
      setPlan({ options: opts, range: r, result: p })
      lastKeyRef.current = framingKey(out.segments, out.keyframes, mainVideoId)
      setNotice(null)
      // (the first plan: the other footage styles and "talks for a long time" asked for ahead, as they are tried next)
      if (ahead) planAhead(clipId, r, opts)
    }
    if (!ask) { void go(); return }
    void overHand(c).then(ok => { if (ok) void go() })
  }
  /** A changed choice plans again at once (the reading is kept) */
  const change = (next: Partial<SubEditOptions>) => { if (cast && options) apply(cast, { ...options, ...next }) }

  /** Sub-edit this clip: planned at once from a reading already kept, else read first */
  async function first() {
    // (a reading kept: its choices too; a new reading numbers the people afresh, so only the footage carries over)
    if (cast && !cantPlan(useEditorStore.getState().segments, cast, range)) { apply(cast, { ...withDefaults(reading?.saved?.options), style }, true, true); return }
    if (!(await overHand(cast))) return
    await startReading(withDefaults({ style }))
  }
  /** Read the clip again (the people may be numbered differently: choices about them start again) */
  async function readAgain() {
    if (!options) return
    if (!(await askConfirm({ title: 'Read the clip again?', body: `Sub-edit reads the clip again ${ON_DEVICE ? 'on this computer (a few minutes per minute of clip; keep this tab open)' : 'on our servers (about a minute per minute of clip)'} and plans it from the new reading. People left out, merged or chosen for a shot start again; the footage and cutaway choices stay.`, confirmLabel: 'Read again', tone: 'warning' }))) return
    const { style: s, follow, autoCutaways, cutawayMs } = options
    await startReading(withDefaults({ style: s, follow, autoCutaways, cutawayMs }))
  }

  // ── What the panel shows ──
  // The plan of the choices as they are now (after an Undo, say, they are older ones): kept, or asked of the server
  useEffect(() => {
    if (!options || !cast || cantPlan(useEditorStore.getState().segments, cast, range)) return
    if (plan && plan.options === options && plan.range[0] === range[0] && plan.range[1] === range[1]) return
    const kept = planMade(clipId, range, options)
    if (kept) { setPlan({ options, range, result: kept }); return }
    let gone = false
    planFor(clipId, range, options).then(result => { if (!gone) setPlan({ options, range, result }) }).catch(() => {})
    return () => { gone = true }
  }, [clipId, options, cast, range[0], range[1]]) // eslint-disable-line react-hooks/exhaustive-deps
  const current = plan && plan.options === options ? plan.result : null
  const report = current?.report ?? null
  // The shot under the playhead (checked a few times a second, not every frame)
  const at = Math.round(srcMs / 200) * 200
  const here = useMemo(() => (current ? shotIn(current.shots, at) : null), [current, at])

  const opts = options ?? withDefaults(reading?.saved?.options)
  const merged = new Set(opts.merge.map(([from]) => from))
  const clipMs = cast ? cast.endMs - cast.startMs : 0
  const everyone = (cast?.people ?? []).filter(p => !merged.has(p.id))
  const mainOnes = everyone.filter(p => p.seenMs >= Math.max(2000, clipMs * 0.02) || opts.exclude.includes(p.id) || opts.include.includes(p.id) || opts.only === p.id)
  const shown = [...mainOnes].sort((a, b) => b.seenMs - a.seenMs).slice(0, 10).sort((a, b) => a.id - b.id)
  const brief = everyone.length - shown.length
  const found = shown.filter(p => p.alive || opts.include.includes(p.id)).length
  const personOf = (id: number) => cast?.people.find(q => q.id === id)

  const heading = (text: string) => <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em]" style={{ color: dim }}>{text}</span>
  const hint = (text: ReactNode, warn = false) => <p className="text-[11.5px] leading-snug" style={{ color: warn ? '#fca5a5' : muted }}>{text}</p>

  // Reading on the worker
  if (busy) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <Title />
        <ReadingProgress job={job} onStop={stopReading} />
      </div>
    )
  }

  if (!applied) {
    const ready = !!cast && !cantPlan(segments, cast, range)
    return (
      <div className="flex flex-col gap-4 p-4">
        <Title />
        <p className="text-[12.5px] leading-relaxed" style={{ color: muted }}>
          Finds everyone in the clip and works out who’s talking. Two people get a split with the talker on top, three a trio with the talker in the middle, and the boxes swap when someone else takes over. One person alone, or someone talking for a long time, gets the whole screen.
        </p>
        {job.status === 'failed' && job.error && hint(job.error, true)}
        {loadFailed && hint('Sub-edit’s reading of this clip couldn’t be loaded. Check the connection.', true)}
        {notice && hint(notice, true)}
        <div className="flex flex-col gap-2">
          {heading('Footage')}
          <Segmented value={style} onChange={setStyle} options={STYLES} label="Footage" />
          {hint(style === 'auto' ? 'Works out if it’s a conversation or a film.' : style === 'film' ? 'One person per shot: whoever’s talking, else the main subject.' : 'Split and trio whenever two or more people are in the shot, with the talker in the main box.')}
        </div>
        <button type="button" onClick={() => { void first() }} disabled={starting || planning}
          className="h-10 rounded-xl text-[13px] font-bold flex items-center justify-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{ background: '#C8FF00', color: '#000' }}>
          {(starting || planning) && <Spinner size={14} style={{ color: '#000' }} />}
          {ready ? 'Sub-edit this clip · ready' : 'Sub-edit this clip'}
        </button>
        {!ready && hint('Our servers read the clip first: about a minute per minute of clip. You can keep working meanwhile.')}
      </div>
    )
  }

  // ── Sub-edited: the choices ──
  const mine = here ? opts.shots?.[here.key] : undefined
  const chosenCount = Object.keys(opts.shots ?? {}).length
  const chooseShot = (pick: number | 'wide' | null) => {
    if (!here) return
    const shots = { ...(opts.shots ?? {}) }
    if (pick == null) delete shots[here.key]; else shots[here.key] = pick
    change({ shots })
  }
  const cutLen = opts.cutawayMs ?? CUTAWAY_MS
  const allCuts = opts.cutaways ?? []
  const cutsHere = here ? allCuts.filter(c => c.atMs >= here.startMs && c.atMs < here.endMs) : []
  const autoOn = opts.autoCutaways !== false
  const autoHere = here ? (report?.cutaways ?? []).filter(c => c.auto && c.atMs >= here.startMs - 1 && c.atMs < here.endMs) : []
  async function addCutaway(person: number) {
    if (!here || !cast) return
    if (here.endMs - at < 300) { setNotice('The camera cuts away just after this moment, so a cutaway here would be too short to see. Go back a little and click again.'); return }
    let tap
    try { tap = await cutawayFor(clipId, range, opts, person, at) } catch (e) { setNotice(e instanceof Error ? e.message : 'Sub-edit couldn’t plan this just now. Try again.'); return }
    if (!tap) { setNotice(`${label(person)} isn’t seen clearly in this shot, so there’s nothing to cut to.`); return }
    change({ cutaways: [...allCuts.filter(c => Math.abs(c.atMs - tap.atMs) > 100), tap].sort((a, b) => a.atMs - b.atMs) })
  }
  function clickPerson(p: CastPerson) {
    if (merging === 'first') { setMerging(p.id); return }
    if (merging != null) {
      if (merging !== p.id) change({ merge: [...opts.merge, [merging, p.id]] })
      setMerging(null)
      return
    }
    if (!p.alive) change({ include: opts.include.includes(p.id) ? opts.include.filter(x => x !== p.id) : [...opts.include, p.id] })
    else change({ exclude: opts.exclude.includes(p.id) ? opts.exclude.filter(x => x !== p.id) : [...opts.exclude, p.id] })
  }
  const left = problemsLeft(report)

  return (
    <div className="flex flex-col gap-5 p-4">
      <Title />
      {blocked && hint(blocked, true)}
      {notice && hint(notice, true)}

      {here && !blocked && (
        <section className="flex flex-col gap-2" aria-label="This shot">
          {heading('This shot')}
          <div className="flex flex-wrap items-center gap-2">
            <Chip on={mine == null} onClick={() => chooseShot(null)}>Auto</Chip>
            {here.people.map(id => (
              <FaceButton key={id} videoUrl={videoUrl} person={personOf(id)} id={id} on={mine === id} size={40}
                onClick={() => chooseShot(id)} title={`Follow ${label(id)} in this shot`} />
            ))}
            <Chip on={mine === 'wide'} onClick={() => chooseShot('wide')}>Whole picture</Chip>
          </div>
          {hint(<>{mine == null ? 'Wrong person in this shot? Click who it should follow. Only this shot changes.' : 'Chosen by you for this shot. Auto gives it back to Sub-edit.'}{chosenCount > 0 ? ` ${chosenCount === 1 ? '1 shot' : `${chosenCount} shots`} chosen by hand.` : ''}</>)}
          {chosenCount > 1 && <div><Chip onClick={() => change({ shots: {} })}>Clear all shots chosen by hand</Chip></div>}
        </section>
      )}

      {here && !blocked && (
        <section className="flex flex-col gap-2" aria-label="Cutaways">
          {heading('Cutaways')}
          <Segmented value={autoOn ? 'on' : 'off'} onChange={v => change({ autoCutaways: v === 'on' })} options={[{ value: 'on', label: 'Automatic' }, { value: 'off', label: 'Off' }]} label="Cutaways" />
          {(autoHere.length > 0 || cutsHere.length > 0) && (
            <div className="flex flex-wrap gap-2">
              {autoHere.map(c => (
                <Chip key={`a${c.atMs}`} onClick={() => change({ skipCutaways: [...(opts.skipCutaways ?? []), c.atMs] })} title="Take this cutaway out">
                  {`${c.who != null ? label(c.who) : 'Guest'} · ${REASON[c.auto!]} at ${clock(c.atMs - range[0])}  ✕`}
                </Chip>
              ))}
              {cutsHere.map(c => (
                <Chip key={`m${c.atMs}`} onClick={() => change({ cutaways: allCuts.filter(x => x.atMs !== c.atMs) })} title="Take this cutaway out">
                  {`${label(c.p)} · yours at ${clock(c.atMs - range[0])}  ✕`}
                </Chip>
              ))}
            </div>
          )}
          {hint(autoOn
            ? 'Sub-edit cuts to the people beside the speaker when they react (namaste, a wave, the crowd clapping or laughing) or when the speaker turns to them, then back. Click one above to take it out.'
            : 'Automatic cutaways are off.')}
          {here.people.length > 0 && !byHand && <div><Chip onClick={() => setByHand(true)}>Add one by hand</Chip></div>}
          {here.people.length > 0 && byHand && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                {here.people.map(id => (
                  <FaceButton key={id} videoUrl={videoUrl} person={personOf(id)} id={id} size={40} onClick={() => { void addCutaway(id) }} title={`Cut to ${label(id)} here`} />
                ))}
              </div>
              {hint(`Pause where someone reacts and click them: the clip cuts to them for ${(cutLen / 1000).toFixed(1)} s, then back.${allCuts.length > 0 ? ` ${allCuts.length === 1 ? '1 cutaway' : `${allCuts.length} cutaways`} of yours in this clip.` : ''}`)}
              <Segmented value={String(cutLen)} onChange={v => change({ cutawayMs: Number(v) })} options={CUT_LENGTHS.map(ms => ({ value: String(ms), label: `${ms / 1000} s` }))} label="Cutaway length" />
            </div>
          )}
        </section>
      )}

      <section className="flex flex-col gap-2" aria-label="People found">
        {heading(`${found === 1 ? 'Found 1 person' : `Found ${found} people`}${brief > 0 ? ` · +${brief} brief faces` : ''}`)}
        <div className="flex flex-wrap gap-2.5">
          {shown.map(p => {
            const picture = !p.alive && !opts.include.includes(p.id)
            const out = picture || opts.exclude.includes(p.id)
            return (
              <button key={p.id} type="button" disabled={!!blocked} onClick={() => clickPerson(p)}
                aria-pressed={!out} aria-label={`Person ${label(p.id)}, ${out ? 'left out' : 'in'}`}
                className="w-[64px] flex flex-col items-center gap-1 p-1.5 rounded-xl transition-colors hover:bg-[rgb(var(--ed-fg)/0.06)] disabled:opacity-50"
                style={{ opacity: out ? 0.45 : 1, outline: merging === p.id ? '2px solid #C8FF00' : merging != null ? '1.5px dashed rgb(var(--ed-fg) / 0.35)' : 'none', outlineOffset: -2 }}>
                <Face videoUrl={videoUrl} person={p} id={p.id} size={48} />
                <span className="text-[12.5px] font-bold" style={{ color: 'var(--ed-text)' }}>{label(p.id)}</span>
                <span className="text-[10.5px] font-medium" style={{ color: muted }}>{picture ? 'Picture?' : out ? 'Left out' : 'In'}</span>
              </button>
            )
          })}
        </div>
        {hint(merging === 'first' ? 'Click the first of the two.' : merging != null ? `Now click who ${label(merging)} really is.` : 'Click someone to leave them out or bring them back.')}
        <div className="flex flex-wrap gap-2">
          <Chip on={merging != null} onClick={() => setMerging(merging != null ? null : 'first')}>{merging != null ? 'Cancel' : 'Two of them are the same person'}</Chip>
          {opts.merge.length > 0 && <Chip onClick={() => change({ merge: opts.merge.slice(0, -1) })}>Undo “same person”</Chip>}
        </div>
      </section>

      <section className="flex flex-col gap-2" aria-label="Footage">
        {heading('Footage')}
        <Segmented value={opts.style ?? 'auto'} onChange={s => change({ style: s })} options={STYLES} label="Footage" />
        {hint((opts.style ?? 'auto') === 'auto' ? 'Works out if it’s a conversation or a film. Choose one if it guessed wrong.' : opts.style === 'film' ? 'One person per shot: whoever’s talking, else the main subject.' : 'Split and trio whenever two or more people are in the shot, with the talker in the main box.')}
      </section>

      <section className="flex flex-col gap-2" aria-label="When someone talks for a long time">
        {heading('When someone talks for a long time')}
        <Segmented value={opts.follow} onChange={follow => change({ follow })} options={[{ value: 'talking', label: 'Full screen on them' }, { value: 'people', label: 'Keep everyone' }]} label="When someone talks for a long time" />
      </section>

      <section className="flex flex-col gap-2" aria-label="Show">
        {heading('Show')}
        <div className="flex flex-wrap gap-2">
          <Chip on={opts.only == null} onClick={() => change({ only: null })}>Everyone</Chip>
          {shown.filter(p => p.alive && !opts.exclude.includes(p.id)).map(p => (
            <Chip key={p.id} on={opts.only === p.id} onClick={() => change({ only: p.id })}>{`Only ${label(p.id)}`}</Chip>
          ))}
        </div>
      </section>

      {planning && hint(<span className="inline-flex items-center gap-1.5"><Spinner size={11} /> Planning…</span>)}
      {report && !planning && hint(left ? `${left} moments couldn’t be framed perfectly. Check them in the preview.` : 'Every frame checked: everyone is in their box, nobody is cut off. ✓', left > 0)}
      {job.status === 'failed' && job.error && hint(job.error, true)}
      <div className="flex flex-wrap gap-2">
        <Chip onClick={() => { void readAgain() }}>Read the clip again</Chip>
      </div>
    </div>
  )
}

function Title() {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-[15px] font-bold text-[var(--ed-text)]">Sub-edit</h3>
      <p className="text-[12px] leading-snug" style={{ color: muted }}>Frames the whole clip for vertical video, on whoever is talking.</p>
    </div>
  )
}

/** While the worker reads the clip: what it's doing, the time left, a bar, and Stop */
function ReadingProgress({ job, onStop }: { job: Job; onStop: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  if (job.device) return <DeviceProgress step={job.device} startedAt={job.startedAt ?? now} now={now} onStop={onStop} />
  const total = job.estimate ?? 60_000
  const waiting = job.startedAt === null
  const elapsed = waiting ? 0 : Math.max(0, now - job.startedAt!)
  const share = waiting ? 0 : Math.min(0.97, elapsed / total)
  const left = total - elapsed
  const step = waiting ? `Waiting for our servers${job.ahead ? ` · ${job.ahead} job${job.ahead === 1 ? '' : 's'} ahead` : ''}`
    : share < 0.3 ? 'Reading the video' : share < 0.75 ? 'Finding everyone and who talks when' : 'Almost there'
  return (
    <div className="flex flex-col gap-2.5" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-[13px] font-bold" style={{ color: 'var(--ed-text)' }}><Spinner size={14} /> {step}…</div>
      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'rgb(var(--ed-fg) / 0.12)' }}>
        <div className="h-full rounded-full transition-[width] duration-1000 ease-linear" style={{ width: `${Math.round(share * 100)}%`, background: '#C8FF00' }} />
      </div>
      <p className="text-[11.5px] tabular-nums" style={{ color: muted }}>
        {waiting ? `Then about ${about(total)}` : left > 3000 ? `About ${about(left)} left` : 'Almost done…'} · you can keep working
      </p>
      <div>
        <button type="button" onClick={onStop} className="h-8 px-3 rounded-lg text-[12px] font-semibold transition-colors hover:bg-[rgba(239,68,68,0.15)]" style={{ color: '#f87171', border: '1px solid rgba(239,68,68,0.35)' }}>Stop</button>
      </div>
    </div>
  )
}

/** While this computer reads the clip: getting Sub-edit ready (the first time), reading, sending; a bar and Stop */
function DeviceProgress({ step, startedAt, now, onStop }: { step: DeviceStep; startedAt: number; now: number; onStop: () => void }) {
  const text = step.stage === 'models' ? 'Getting Sub-edit ready on this computer (once: about 90 MB)'
    : step.stage === 'reading' ? (step.fraction < 0.8 ? 'Finding everyone in the clip' : 'Working out who talks when') : 'Almost there'
  // (time left from the reading's own pace, once it has some)
  const elapsed = Math.max(0, now - startedAt)
  const left = step.stage === 'reading' && step.fraction > 0.05 ? (elapsed / step.fraction) * (1 - step.fraction) : null
  return (
    <div className="flex flex-col gap-2.5" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-[13px] font-bold" style={{ color: 'var(--ed-text)' }}><Spinner size={14} /> {text}…</div>
      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'rgb(var(--ed-fg) / 0.12)' }}>
        <div className="h-full rounded-full transition-[width] duration-500 ease-linear" style={{ width: `${Math.round(Math.min(1, step.fraction) * 100)}%`, background: '#C8FF00' }} />
      </div>
      <p className="text-[11.5px] tabular-nums" style={{ color: muted }}>
        {left !== null && left > 3000 ? `About ${about(left)} left · keep this tab open` : 'Keep this tab open'}
      </p>
      <div>
        <button type="button" onClick={onStop} className="h-8 px-3 rounded-lg text-[12px] font-semibold transition-colors hover:bg-[rgba(239,68,68,0.15)]" style={{ color: '#f87171', border: '1px solid rgba(239,68,68,0.35)' }}>Stop</button>
      </div>
    </div>
  )
}

function Chip({ on, onClick, children, title }: { on?: boolean; onClick: () => void; children: ReactNode; title?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} title={title}
      className="h-8 px-3 rounded-full text-[12px] font-semibold transition-colors whitespace-nowrap"
      style={on
        ? { background: 'rgba(200,255,0,0.14)', color: 'var(--ed-accent-text)', boxShadow: 'inset 0 0 0 1.5px rgba(200,255,0,0.55)' }
        : { background: 'rgb(var(--ed-fg) / 0.07)', color: 'var(--ed-text)' }}>
      {children}
    </button>
  )
}

function Segmented<T extends string>({ value, onChange, options, label: name }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={name} className="flex rounded-xl p-1 gap-1" style={{ background: 'rgb(var(--ed-fg) / 0.06)' }}>
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => { if (value !== o.value) onChange(o.value) }}
          className="flex-1 h-8 px-2 rounded-lg text-[12px] font-semibold transition-colors"
          style={value === o.value ? { background: 'rgb(var(--ed-fg) / 0.14)', color: 'var(--ed-text)' } : { color: muted }}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A person's face, cut from the video where they are seen best (their letter until it's ready) */
function Face({ videoUrl, person, id, size }: { videoUrl: string | null; person: CastPerson | undefined; id: number; size: number }) {
  const b = person?.bestBox
  const box = b && b.length === 4 ? (() => {
    // (a little room around the face)
    const x = Math.max(0, b[0] - b[2] * 0.25), y = Math.max(0, b[1] - b[3] * 0.3)
    return { x, y, w: Math.min(1 - x, b[2] * 1.5), h: Math.min(1 - y, b[3] * 1.5) }
  })() : null
  const url = useFaceAt(videoUrl, person ? person.bestMs : null, box)
  return (
    <span className="rounded-full overflow-hidden flex items-center justify-center font-extrabold shrink-0"
      style={{ width: size, height: size, fontSize: size * 0.38, background: 'rgb(var(--ed-fg) / 0.1)', color: 'var(--ed-text)' }}>
      {url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={url} alt="" className="w-full h-full object-cover" />
        : label(id)}
    </span>
  )
}

function FaceButton({ videoUrl, person, id, on, size, onClick, title }: { videoUrl: string | null; person: CastPerson | undefined; id: number; on?: boolean; size: number; onClick: () => void; title: string }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title} aria-pressed={on}
      className="flex flex-col items-center gap-0.5 p-1 rounded-xl transition-colors hover:bg-[rgb(var(--ed-fg)/0.06)]"
      style={{ boxShadow: on ? 'inset 0 0 0 2px #C8FF00' : undefined }}>
      <Face videoUrl={videoUrl} person={person} id={id} size={size} />
      <span className="text-[11px] font-bold" style={{ color: muted }}>{label(id)}</span>
    </button>
  )
}
