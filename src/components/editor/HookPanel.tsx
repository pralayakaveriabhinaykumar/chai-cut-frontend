'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { CaptionsFirstDialog, type CaptionsFirstAsk } from './CaptionsFirstDialog'
import { noEmoji } from '@/lib/shared/noEmoji'
import { captionsCard, NO_SPEECH_MESSAGE } from '@/lib/shared/hookCaptions'
import { hookTitleIn, type HookTitleScript } from '@/lib/shared/hookTitle'
import { Spinner } from '@/components/ui/spinner'
import { SoundLibrary } from './SoundLibrary'
import type { SoundItem } from '@/modules/editor/soundCatalog'
import type { HookSound } from '@/lib/shared/hookSounds'

// ── The Hook tool (hook plan 7.1–7.3, desktop editor only) ────────────────────────────────────────────
// "Make hook" asks the server (server/services/hooks.ts) to find the clip's best few seconds; the worker
// makes them into a short video of its own. Once ready, the editor puts it first in the clip (EditorShell
// useHook: an inserted video at 0, joined by the transition the engine picked). It is an ordinary inserted
// video from then on: trimmed, moved or deleted on the timeline like any other.

export interface HookItem {
  id: string
  kind: 'make' | 'another' | 'restyle'
  status: 'queued' | 'running' | 'ready' | 'none' | 'failed'
  progress: number
  /** Why nothing was made; while it is made, what is being done (a weak clip's second step); beside a finished hook, that it is only the best there was */
  user_message: string | null
  mood: string | null
  style: string | null
  hook_video_id: string | null
  duration_ms: number | null
  url: string | null
  transition: { kind: string; ms: number } | null
  choices_left: number
  /** The moods this clip has a moment for (the other style buttons are off) */
  moods?: string[]
  /** Its moment is of its own mood (an old "Heated" made from the funny moment is not) */
  fits?: boolean
  /** The looks this moment was made in, best first: the user picks one, free (2026-12-09) */
  looks?: HookLook[]
  /** The clip was trimmed so this hook's moment isn't in it any more (a new hook is free) */
  stale?: boolean
  /** What it says about a real person: shown so the user can decide before keeping it */
  risks?: string[]
  /** Nothing was made: few exciting moments, so the user is asked ("Make it anyway") */
  asks?: boolean
  /** The clip should simply start later */
  start_later?: { cut_ms: number; first_words: string; done?: boolean } | null
  /** The looks a burst can still be made in */
  more_looks?: string[]
  /** Its title (14 Dec): put over the hook as an ordinary text the user can edit or delete. Never an emoji */
  title?: { text: string; roman: string | null } | null
  /** (spec 013) the look's sound effects as separate files: put on the timeline as sounds when the hook goes in */
  sounds?: HookLookSound[]
}

/** One of a look's sound effects, with a playable link */
export type HookLookSound = HookSound & { url: string }

export interface HookLook { look: string; video_id: string; duration_ms: number | null; url: string; transition: { kind: string; ms: number } | null; sounds?: HookLookSound[] }

/** (spec 013) The hook in the clip's sound effects, as the editor lists them for the panel */
export interface HookSoundRow { id: string; label: string; changed: boolean; was?: string }

/** A hook's looks (one, the hook itself, for a hook made before looks) */
const looksOf = (h: HookItem): HookLook[] => h.looks?.length ? h.looks
  : h.hook_video_id && h.url ? [{ look: h.style ?? h.mood ?? 'hook', video_id: h.hook_video_id, duration_ms: h.duration_ms, url: h.url, transition: h.transition }] : []
/** The hook as one of its looks (what the editor puts first) */
const withLook = (h: HookItem, l: HookLook): HookItem => ({ ...h, hook_video_id: l.video_id, url: l.url, duration_ms: l.duration_ms, transition: l.transition, sounds: l.sounds })
/** A look's name, in words (the engine's look names: hook_style.py LOOKS) */
const LOOK_NAMES: Record<string, string> = { funny_freeze: 'Freeze', funny_laugh: 'Laugh', pop: 'Bright', soft: 'Soft', film: 'Black and white' }
const lookName = (look: string) => LOOK_NAMES[look]
  ?? look.replace(/^(heated|shocking|emotional|funny|advice|story|inspiring|suspense|hot_take|savage|mass|prank|reaction|challenge|banter)_/, '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

interface HooksState { enabled: boolean; hooks: HookItem[]; prices: { make: number; redo: number }; captions?: 'ok' | 'none' | 'no_speech'; min_ms?: number; silent_ok?: boolean }

/** The looks a hook can be changed to, in words (the engine's moods) */
const STYLES: Array<{ mood: string; name: string }> = [
  { mood: 'shocking', name: 'Shocking' }, { mood: 'funny', name: 'Funny' }, { mood: 'emotional', name: 'Emotional' },
  { mood: 'heated', name: 'Heated' }, { mood: 'advice', name: 'Advice' }, { mood: 'story', name: 'Story' },
  // (10 Dec, the new moods: hook_judge.py MOODS)
  { mood: 'inspiring', name: 'Inspiring' }, { mood: 'suspense', name: 'Suspense' }, { mood: 'hot_take', name: 'Hot take' },
  // (13 Dec, hook plan phase 4: a line aimed at someone; a hero / big-entry moment)
  { mood: 'savage', name: 'Savage' }, { mood: 'mass', name: 'Mass' },
  // (19 Dec, hook Track A4: someone tricked; a face reacting; a dare and its payoff; two voices teasing)
  { mood: 'prank', name: 'Prank' }, { mood: 'reaction', name: 'Reaction' }, { mood: 'challenge', name: 'Challenge' },
  { mood: 'banter', name: 'Banter' },
]
const styleName = (mood: string | null) => STYLES.find(s => s.mood === mood)?.name ?? 'Hook'

const fg = (a: number) => `rgb(var(--ed-fg) / ${a})`

const SFX_KEY = 'hook-sfx'
/** The questions answered "Leave my clip as it is" (hook ids, in this browser) */
const LEFT_KEY = 'hook-left'
const leftOnes = (): string[] => { try { const v = JSON.parse(localStorage.getItem(LEFT_KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }

// The panel closes when another tool opens. What it knew is kept per clip, so it opens on that at once (it showed
// "Loading…" each time, user's recording 2026-12-09) and is refreshed behind it; and a hook asked for here is
// still put in the clip by itself when it's ready, though the panel was closed meanwhile.
const lastState = new Map<string, HooksState>()
export const keepHooks = (clipId: string, state: HooksState) => { lastState.set(clipId, state) }
const waitingFor = new Set<string>()
const making = (h: HookItem | undefined) => !!h && (h.status === 'queued' || h.status === 'running')

export function HookPanel({ clipId, clipMs, inClipVideoId, onCreditsChanged, onReady, onUse, onRemove, onStartLater, beforeMake, titleScript = 'native', onTitleScript, captionsBusy = false, noCaptions = false,
  freePlan = false, balance = null, captionPrice = null, hookAfterCaptions = false, captionsError = null, onCaptionsThenHook, startToken = 0, onStarted, captionsJustMade = false,
  sounds = [], soundsChanged = false, onChangeSound, onRemoveSound, onOwnSounds, onListen }: {
  clipId: string
  /** The clip's own length (the engine needs 15 s) */
  clipMs: number
  /** The hook video at the start of the clip now, if any */
  inClipVideoId: string | null
  onCreditsChanged: () => void
  /** Every hook that is ready (so the editor can play them) */
  onReady: (hooks: HookItem[]) => void
  /** Put this hook first in the clip (in place of the one there) */
  onUse: (hook: HookItem) => void
  onRemove: () => void
  /** Start later: takes this much off the clip's start (ms, as it plays now); false when it can't be */
  onStartLater?: (cutMs: number) => boolean
  /** Waits for the editor's unsaved trim to be saved, so the hook is made from the clip as the user sees it */
  beforeMake?: () => Promise<void>
  /** The title's script (Native / Hybrid) and the switch (14 Dec); no switch without onTitleScript */
  titleScript?: HookTitleScript
  onTitleScript?: (hook: HookItem, script: HookTitleScript) => void
  /** (14 Dec) the clip's captions are being made right now: the hook waits for them (a hook started before them read
   *  no words and said "no speech"). With no captions at all the worker fills the words from the video's reference
   *  transcript (jobs/make_hook.ts, lib/hookWords.ts), so a clip without captions may still make a hook. */
  captionsBusy?: boolean
  /** (22 Dec, user) the clip has no captions: Make hook is locked until it has them (the hook is picked from what is
   *  said; a hook made without them found no words and said "no speech"). The server refuses one too (services/hooks.ts) */
  noCaptions?: boolean
  /** (22 Dec, user) Make hook on a clip with no captions: a pop-up, then one button gets the captions and makes the
   *  hook. The plan (captions are on Starter and above), the balance, the captions' price (null: credits off) */
  freePlan?: boolean
  balance?: number | null
  captionPrice?: number | null
  /** "Get captions + make hook" was pressed: the captions are being made, the hook follows (EditorShell) */
  hookAfterCaptions?: boolean
  /** Those captions failed or found no speech: no hook was made */
  captionsError?: string | null
  onCaptionsThenHook?: () => void
  /** Raised by the editor when those captions are ready: the hook is made now, once */
  startToken?: number
  /** Told at once when that hook is started, so the editor clears startToken: a panel opened again later (a new
   *  one, with no memory of it) never starts a second hook and charges again */
  onStarted?: () => void
  /** Those captions were made here and the hook hasn't started yet: "Captions are ready." over Make hook */
  captionsJustMade?: boolean
  /** (spec 013, user 23 Dec: "the same way we should show the sound effects in there so that user will change as he
   *  likes") the hook in the clip's sound effects (ordinary sounds on the timeline): each changed for a library sound
   *  at the same spot, or removed; soundsChanged: one was changed or removed, so "Back to the hook's own" is offered */
  sounds?: HookSoundRow[]
  soundsChanged?: boolean
  onChangeSound?: (id: string, item: SoundItem) => Promise<void>
  onRemoveSound?: (id: string) => void
  onOwnSounds?: () => void
  /** A library sound starts playing here: the editor's playback stops */
  onListen?: () => void
}) {
  const [state, setState] = useState<HooksState | null>(() => lastState.get(clipId) ?? null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The hook's sound effects (whoosh, hit, riser…): on unless switched off; remembered in this browser, used for the
  // next hook made (user, 2026-12-10 — a switch, no free remake of the one there)
  const [sfx, setSfx] = useState(true)
  useEffect(() => { try { if (localStorage.getItem(SFX_KEY) === 'off') setSfx(false) } catch { /* (no storage) */ } }, [])
  const flipSfx = () => setSfx(v => { try { localStorage.setItem(SFX_KEY, v ? 'off' : 'on') } catch { /* */ } return !v })
  // A hook the user asked for here: put in the clip by itself when it's ready
  const waitingRef = useRef(waitingFor.has(clipId))
  useEffect(() => { if (waitingRef.current) waitingFor.add(clipId) })   // (kept for the next opening)
  const url = `/api/clips/${clipId}/hook`
  // The question "few exciting moments", put away once it is answered with "Leave my clip as it is"
  const [left, setLeft] = useState<string[]>([])
  useEffect(() => { setLeft(leftOnes()) }, [])
  const leave = (id: string) => { const v = [...leftOnes().slice(-49), id]; try { localStorage.setItem(LEFT_KEY, JSON.stringify(v)) } catch { /* */ } setLeft(v) }
  const [startedLater, setStartedLater] = useState<string | null>(null)

  // (the editor's handlers are new on each of its redraws: read through a ref, so loading doesn't start again)
  const on = useRef({ onReady, onUse, onCreditsChanged })
  on.current = { onReady, onUse, onCreditsChanged }
  const take = useCallback((s: HooksState) => {
    lastState.set(clipId, s)
    setState(s)
    on.current.onReady(s.hooks.filter(h => h.status === 'ready' && h.hook_video_id && h.url))
    const latest = s.hooks[0]
    if (waitingRef.current && latest && !making(latest)) {
      waitingRef.current = false
      waitingFor.delete(clipId)
      on.current.onCreditsChanged()
      if (latest.status === 'ready' && latest.hook_video_id) on.current.onUse(latest)
    }
  }, [clipId])

  const load = useCallback(async () => {
    const res = await fetch(url).catch(() => null)
    const data = await res?.json().catch(() => null)
    if (!res?.ok) { setError(data?.error ?? 'Hooks could not be loaded.'); return }
    setError(null)
    take(data)
  }, [url, take])

  useEffect(() => { void load() }, [load])
  // While one is being made: asked again every 3 s
  const latest = state?.hooks[0]
  const isMaking = making(latest)
  useEffect(() => {
    if (!isMaking) return
    waitingRef.current = true
    const t = setInterval(() => { void load() }, 3000)
    return () => clearInterval(t)
  }, [isMaking, load])

  // The price is on the button, so a tap pays and starts: no "are you sure" (credits come back if no hook is made)
  async function ask(path: string, body: Record<string, unknown> = {}) {
    setBusy(true)
    setError(null)
    try {
      await beforeMake?.().catch(() => {})
      const res = await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, pay: true, ...(sfx ? {} : { sfx: false }) }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? 'Something went wrong. Try again.'); return }
      waitingRef.current = true
      onCreditsChanged()
      take(data)
    } catch {
      setError('No connection. Try again.')
    } finally {
      setBusy(false)
    }
  }

  // (22 Dec, user) Make hook on a clip with no captions: a short pop-up, only then. One total (captions once for this
  // clip + this hook); too few credits: the top-up; the Free plan has no captions: the plans
  const [capAsk, setCapAsk] = useState<CaptionsFirstAsk | null>(null)
  function captionsFirst(hookPrice: number) {
    setCapAsk(captionsCard({ freePlan: !!freePlan, balance: balance ?? null, captionPrice: captionPrice ?? null, hookPrice }))
  }
  // (spec 012) captions made here just finished: ask again, so a clip read with nothing said shows "no speech" (the
  // server knows it was read) instead of the card, which would charge for the same captions twice
  const wasBusy = useRef(!!captionsBusy)
  useEffect(() => {
    if (wasBusy.current && !captionsBusy) void load()
    wasBusy.current = !!captionsBusy
  }, [captionsBusy, load])

  // (22 Dec) the captions asked for by "Get captions + make hook" are ready: the hook starts by itself, once
  const startedRef = useRef(0)
  useEffect(() => {
    if (!startToken || startedRef.current === startToken || !state || busy || making(state.hooks[0])) return
    startedRef.current = startToken
    onStarted?.()
    void ask('')
  }, [startToken, state, busy]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) {
    return <div className="p-4 flex items-center gap-2 text-[12px]" style={{ color: fg(0.55) }}>{error ?? <><Spinner size={14} /> Loading…</>}</div>
  }
  const prices = state.prices
  // (spec 012, R3) no words in the clip, and its speech was already read: no card, nothing to pay, just say why
  // (the new hook is made from the picture when nobody speaks: no captions to wait for)
  const silentOk = !!state.silent_ok && !!noCaptions && state.captions === 'no_speech'
  const noSpeech = !silentOk && !!noCaptions && (state.captions === 'no_speech' || captionsError === NO_SPEECH_MESSAGE)
  const ready = state.hooks.filter(h => h.status === 'ready' && h.url)
  const current = ready.find(h => looksOf(h).some(l => l.video_id === inClipVideoId)) ?? null
  const shown = current ?? ready[0] ?? null
  // The look on show: the one in the clip, else the best
  const shownLooks = shown ? looksOf(shown) : []
  const shownLook = shownLooks.find(l => l.video_id === inClipVideoId) ?? shownLooks[0] ?? null
  const tooShort = clipMs < (state.min_ms ?? 15_000)
  const question = latest?.asks ? latest : null
  const asking = !!question && !left.includes(question.id)      // (its two buttons are the way on: no Make hook beside them)
  const lastNone = latest && !question && (latest.status === 'none' || latest.status === 'failed') ? latest : null
  const later = latest?.status === 'ready' && latest.start_later ? latest : null

  const mainBtn = 'w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-[13px] font-semibold transition-opacity disabled:opacity-50'
  const quietBtn = 'flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-[12px] font-semibold transition-colors disabled:opacity-50'

  return (
    <div className="p-4 flex flex-col gap-4">
      <p className="text-[12px] leading-snug" style={{ color: fg(0.55) }}>
        Puts the most gripping few seconds of this clip at the very start, so people stop scrolling.
      </p>

      {isMaking && latest && (
        <div className="flex flex-col gap-2 p-3 rounded-xl" style={{ background: fg(0.04), border: `1px solid ${fg(0.1)}` }} aria-live="polite">
          <div className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ed-text)' }}>
            <Spinner size={14} />
            {latest.kind === 'make' ? `${latest.user_message ?? 'Finding the best moment'}…` : latest.kind === 'another' ? 'Making another hook…' : 'Changing the style…'}
            <span className="ml-auto tabular-nums text-[12px]" style={{ color: fg(0.55) }}>{Math.max(1, latest.progress)}%</span>
          </div>
          <div className="h-1 rounded-full overflow-hidden" style={{ background: fg(0.1) }}>
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(3, latest.progress)}%`, background: 'var(--accent)' }} />
          </div>
          <p className="text-[11px]" style={{ color: fg(0.45) }}>{state.silent_ok ? 'This takes about two minutes.' : 'This takes a few minutes.'} You can keep editing.</p>
        </div>
      )}

      {!isMaking && question && asking && (
        <div className="flex flex-col gap-3 p-3 rounded-xl text-[13px] leading-snug" style={{ background: fg(0.04), border: `1px solid ${fg(0.14)}`, color: fg(0.85) }} role="status">
          <p>{question.user_message}</p>
          <div className="flex flex-col gap-2">
            <button type="button" disabled={busy} className={mainBtn} style={{ background: 'var(--accent)', color: '#0b0b0b' }} onClick={() => void ask('', { anyway: true })}>
              {busy && <Spinner size={14} />} Make it anyway <span style={{ opacity: 0.7 }}>· {prices.make} credits</span>
            </button>
            <button type="button" disabled={busy} className={quietBtn} style={{ color: fg(0.85), border: `1px solid ${fg(0.14)}` }} onClick={() => leave(question.id)}>
              Leave my clip as it is
            </button>
          </div>
          <p className="text-[11px]" style={{ color: fg(0.5) }}>No credits were used.</p>
        </div>
      )}

      {!isMaking && later && (
        <div className="flex flex-col gap-3 p-3 rounded-xl text-[13px] leading-snug" style={{ background: fg(0.04), border: `1px solid ${fg(0.14)}`, color: fg(0.85) }} role="status">
          {startedLater === later.id || later.start_later!.done
            ? <p>Done. Your clip now starts there. Undo brings the start back.</p>
            : <>
              <p>This clip opens slowly. The best hook is to start it {(later.start_later!.cut_ms / 1000).toFixed(1)} s later{later.start_later!.first_words ? <>, on “{later.start_later!.first_words}”</> : null}.</p>
              <button type="button" className={mainBtn} style={{ background: 'var(--accent)', color: '#0b0b0b' }}
                onClick={() => { if (onStartLater?.(later.start_later!.cut_ms)) setStartedLater(later.id); else setError('The start could not be trimmed. Trim it on the timeline.') }}>
                Start the clip there
              </button>
              {/* (with a note: a hook was looked for already, and this is better) */}
              {later.user_message ? <p className="text-[11px]" style={{ color: fg(0.6) }}>{later.user_message}</p>
                : <button type="button" disabled={busy} className={quietBtn} style={{ color: fg(0.85), border: `1px solid ${fg(0.14)}` }} onClick={() => void ask('', { anyway: true })}>
                  {busy && <Spinner size={14} />} Make a hook anyway <span style={{ opacity: 0.7 }}>· {prices.make} credits</span>
                </button>}
            </>}
        </div>
      )}

      {!isMaking && lastNone && (
        <div className="p-3 rounded-xl text-[12px] leading-snug" style={{ background: fg(0.04), border: `1px solid ${fg(0.1)}`, color: fg(0.75) }} role="status">
          {lastNone.user_message ?? 'No hook this time.'} {lastNone.status === 'none' || lastNone.status === 'failed' ? 'No credits were used.' : ''}
        </div>
      )}

      {shown && !isMaking && (
        <div className="flex flex-col gap-3">
          <div className="flex gap-3 items-start">
            <video key={shownLook?.video_id ?? shown.id} src={shownLook?.url ?? shown.url!} muted playsInline loop autoPlay className="shrink-0 rounded-lg object-cover"
              style={{ width: 72, aspectRatio: '9 / 16', background: '#000' }} aria-label="The hook" />
            <div className="min-w-0 flex flex-col gap-1">
              <span className="text-[13px] font-semibold" style={{ color: 'var(--ed-text)' }}>{styleName(shown.mood)} hook</span>
              <span className="text-[11px]" style={{ color: fg(0.5) }}>
                {shownLook?.duration_ms ? `${(shownLook.duration_ms / 1000).toFixed(1)} s` : ''}{current ? ' · at the start of your clip' : ' · not in your clip'}
              </span>
              {shown.user_message && <span role="note" className="text-[11px] leading-snug" style={{ color: fg(0.7) }}>{shown.user_message}</span>}
              {!!shown.risks?.length && (
                <span role="note" className="text-[11px] leading-snug break-words" style={{ color: '#fbbf24' }}>
                  Check before you keep it: {shown.risks.join('. ')}
                </span>
              )}
              {shown.title?.text && (
                // (14 Dec: the title goes over the hook as a normal text; edit or delete it there, like any text)
                <span className="text-[12px] leading-snug break-words" style={{ color: fg(0.75) }} title="Shown over the hook as a text you can edit or delete">
                  Title: {hookTitleIn(shown.title, titleScript)}
                </span>
              )}
              {shown.title?.text && shown.title.roman && noEmoji(shown.title.roman) !== noEmoji(shown.title.text) && onTitleScript && (
                // (user, 14 Dec: the title in the speaker's script, or Hybrid = all in English letters)
                <div role="radiogroup" aria-label="Title script" className="cap-seg self-start">
                  {(['native', 'hybrid'] as const).map(sc => (
                    <button key={sc} type="button" role="radio" aria-checked={titleScript === sc} data-on={titleScript === sc || undefined}
                      title={sc === 'native' ? 'In the speaker\u2019s own script' : 'All in English letters'}
                      onClick={() => { if (titleScript !== sc) onTitleScript(shown, sc) }} className="cap-seg-btn">
                      {sc === 'native' ? 'Native' : 'Hybrid'}
                    </button>
                  ))}
                </div>
              )}
              {current
                ? <button type="button" onClick={onRemove} className="self-start mt-1 text-[12px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.7) }}>Remove from clip</button>
                : <button type="button" onClick={() => onUse(shownLook ? withLook(shown, shownLook) : shown)} className="self-start mt-1 text-[12px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.85) }}>Put in clip</button>}
            </div>
          </div>

          {shown.stale && (
            <div className="flex flex-col gap-2 p-2.5 rounded-lg text-[12px] leading-snug" style={{ color: fg(0.8), border: `1px solid ${fg(0.14)}`, background: fg(0.04) }}>
              <span>You changed the clip, so this hook&apos;s moment isn&apos;t in it any more.</span>
              <button type="button" disabled={busy} className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-semibold disabled:opacity-60"
                style={{ background: 'var(--accent)', color: '#0b0b0b' }}
                onClick={() => void ask('')}>
                {busy && <Spinner size={12} />} Make a new hook <span style={{ opacity: 0.7 }}>· free</span>
              </button>
            </div>
          )}

          {!shown.stale && shownLooks.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: fg(0.45) }}>Pick a look · free</span>
              <div className="grid grid-cols-3 gap-1.5">
                {shownLooks.map(l => {
                  const inClip = l.video_id === inClipVideoId
                  return (
                    <button key={l.video_id} type="button" aria-pressed={inClip} disabled={inClip}
                      onClick={() => onUse(withLook(shown, l))}
                      className="flex flex-col gap-1 p-1 rounded-lg text-left transition-colors disabled:cursor-default"
                      style={{ border: `1px solid ${inClip ? 'var(--accent)' : fg(0.12)}`, background: inClip ? fg(0.06) : 'transparent' }}>
                      <video src={l.url} muted playsInline loop autoPlay className="w-full rounded-md object-cover"
                        style={{ aspectRatio: '9 / 16', background: '#000' }} aria-hidden />
                      <span className="px-0.5 text-[11px] font-semibold truncate" style={{ color: inClip ? 'var(--ed-text)' : fg(0.7) }}>{lookName(l.look)}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* (a burst is made in one look; another only when it is asked for) */}
          {!shown.stale && !!shown.more_looks?.length && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: fg(0.45) }}>More looks · {prices.redo} credit</span>
              <div className="grid grid-cols-3 gap-1.5">
                {shown.more_looks.map(l => (
                  <button key={l} type="button" disabled={busy} onClick={() => void ask('/restyle', { look: l })}
                    className="px-2 py-1.5 rounded-md text-[12px] font-semibold transition-colors disabled:cursor-default" style={{ color: fg(0.7), border: `1px solid ${fg(0.12)}` }}>
                    {lookName(l)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {current && !shown.stale && (sounds.length > 0 || soundsChanged) && onChangeSound && (
            <HookSoundsList sounds={sounds} changed={soundsChanged} onChange={onChangeSound} onRemove={id => onRemoveSound?.(id)}
              onOwn={() => onOwnSounds?.()} onListen={onListen} />
          )}

          {!shown.stale && <div className="flex gap-2">
            <button type="button" disabled={busy || shown.choices_left < 1} className={quietBtn} style={{ color: fg(0.85), border: `1px solid ${fg(0.14)}` }}
              title={shown.choices_left < 1 ? 'There are no other strong moments in this clip' : undefined}
              onClick={() => void ask('/another')}>
              Try another <span style={{ color: fg(0.5) }}>· {prices.redo}</span>
            </button>
          </div>}
          {/* (14 Dec, user: a new user must SEE why "Try another" does nothing, not only on hover) */}
          {!shown.stale && shown.choices_left < 1 && (
            <p className="-mt-1 text-[11px] leading-snug" style={{ color: fg(0.55) }}>
              {shown.kind === 'make'
                ? <>{shown.user_message ? 'Nothing else in this clip came close' : 'Only one strong moment in this clip'}, so there&apos;s no other hook to try.</>
                : <>You&apos;ve seen every strong moment in this clip, so there&apos;s no other hook to try.</>}
            </p>
          )}

          {!shown.stale && <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: fg(0.45) }}>Change style · {prices.redo} credit</span>
            <div className="grid grid-cols-3 gap-1.5">
              {STYLES.map(s => {
                const on = s.mood === shown.mood
                // (no moment of this mood in the clip: nothing to make, so nothing to pay for)
                // (one made in this style already: put back in, free)
                const made = on ? null : ready.find(h => h.mood === s.mood && h.fits !== false && !h.stale) ?? null
                const none = !on && !made && !!shown.moods && !shown.moods.includes(s.mood)
                return (
                  <button key={s.mood} type="button" disabled={busy || on || none} aria-pressed={on}
                    title={none ? `This clip has no ${s.name.toLowerCase()} moment` : made ? 'Already made: free' : undefined}
                    onClick={() => made ? onUse(made) : void ask('/restyle', { mood: s.mood })}
                    className="px-2 py-1.5 rounded-md text-[12px] font-semibold transition-colors disabled:cursor-default"
                    style={on ? { color: 'var(--ed-text)', background: fg(0.12) }
                      : { color: fg(none ? 0.3 : 0.7), border: `1px solid ${fg(none ? 0.06 : 0.12)}` }}>
                    {s.name}
                  </button>
                )
              })}
            </div>
            {shown.moods && STYLES.some(s => s.mood !== shown.mood && !shown.moods!.includes(s.mood)) && (
              <p className="text-[11px] leading-snug" style={{ color: fg(0.45) }}>
                Each style needs a moment of that mood in your clip. The ones that are off have none.
              </p>
            )}
          </div>}
        </div>
      )}

      {/* (22 Dec) the captions made for this clip's first hook: say so above its button */}
      {!shown && !isMaking && !tooShort && !noCaptions && !captionsBusy && captionsJustMade && (
        <p className="text-[12px] leading-snug font-semibold" style={{ color: fg(0.8) }}>Captions are ready.</p>
      )}
      {/* (22 Dec, user) a clip with no captions: Make hook opens a small card in its place (CaptionsFirstDialog) */}
      {!shown && !isMaking && capAsk && noCaptions && !noSpeech && !captionsBusy && (
        <CaptionsFirstDialog ask={capAsk} onGo={() => onCaptionsThenHook?.()} onClose={() => setCapAsk(null)} />
      )}
      {!shown && !isMaking && !asking && !(later && startedLater !== later.id && !later.start_later!.done) && !(capAsk && noCaptions && !noSpeech && !captionsBusy) && (
        <button type="button" disabled={busy || tooShort || captionsBusy || noSpeech} className={mainBtn} style={{ background: 'var(--accent)', color: '#0b0b0b' }}
          onClick={() => (noCaptions && !silentOk ? captionsFirst(prices.make) : void ask(''))}>
          {busy && <Spinner size={14} />} Make hook <span style={{ opacity: 0.7 }}>· {prices.make} credits</span>
        </button>
      )}
      {/* (14 Dec, user: say plainly why Make hook waits) */}
      {!shown && !isMaking && !tooShort && captionsBusy && (
        <p className="text-[11px] leading-snug" style={{ color: fg(0.55) }}>
          {hookAfterCaptions
            ? <>Step 1 of 2: making captions. Your hook starts by itself as soon as they&apos;re ready.</>
            : <>Captions are being made. You can make the hook as soon as they&apos;re ready.</>}
        </p>
      )}
      {!shown && !isMaking && !tooShort && !captionsBusy && noSpeech && (
        <p className="text-[11px] leading-snug" style={{ color: fg(0.55) }}>{NO_SPEECH_MESSAGE} Hooks are picked from what is said.</p>
      )}
      {!shown && !isMaking && !captionsBusy && captionsError && !noSpeech && !silentOk && (
        <p className="text-[11px] leading-snug" style={{ color: '#f87171' }}>{captionsError} No hook was made, and no hook credits were taken.</p>
      )}
      {tooShort && !shown && <p className="text-[11px]" style={{ color: fg(0.5) }}>The clip needs to be at least 15 seconds long for a hook.</p>}
      {!isMaking && !tooShort && (
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex flex-col">
            <span className="text-[12px] font-semibold" style={{ color: fg(0.8) }}>Sound effects</span>
            <span className="text-[11px] leading-snug" style={{ color: fg(0.45) }}>Whoosh and hit sounds in the next hook you make</span>
          </div>
          {/* (the editor's switch: a black track, the lime only on the knob when on — TextOverlayPanel) */}
          <button type="button" role="switch" aria-checked={sfx} aria-label="Sound effects" onClick={flipSfx}
            className="ml-auto relative shrink-0 rounded-full transition-colors"
            style={{ width: 36, height: 20, background: '#0a0a0a', boxShadow: `inset 0 0 0 1px ${sfx ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.14)'}` }}>
            <span className="absolute rounded-full transition-all"
              style={{ top: 3, left: sfx ? 19 : 3, width: 14, height: 14, background: sfx ? '#c8ff00' : 'rgba(255,255,255,0.45)' }} />
          </button>
        </div>
      )}
      {error && <p className="text-[12px]" role="alert" style={{ color: '#f87171' }}>{error}</p>}
    </div>
  )
}

/**
 * (spec 013) The hook's sound effects in the clip: each is an ordinary sound on the timeline too. Change = a sound from
 * the library in its place (same spot, the effect's level, cut to the effect's length); Remove; and, once one was
 * changed or removed, Back to the hook's own sounds.
 */
function HookSoundsList({ sounds, changed, onChange, onRemove, onOwn, onListen }: {
  sounds: HookSoundRow[]
  changed: boolean
  onChange: (id: string, item: SoundItem) => Promise<void>
  onRemove: (id: string) => void
  onOwn: () => void
  onListen?: () => void
}) {
  const [picking, setPicking] = useState<string | null>(null)
  const row = picking ? sounds.find(s => s.id === picking) ?? null : null
  if (row) return (
    <div className="flex flex-col gap-1.5 min-h-0" data-hook-sound-picker>
      <button type="button" onClick={() => setPicking(null)} className="self-start text-[12px] font-medium hover:underline" style={{ color: fg(0.7) }}>
        ← Back to the hook
      </button>
      <p className="text-[11px] leading-snug" style={{ color: fg(0.55) }}>
        Pick a sound for &ldquo;{row.label}&rdquo;. It plays at the same spot and the same level.
      </p>
      <div className="-mx-4">
        <SoundLibrary only="sfx" useLabel="Use this sound" onListen={onListen}
          onAdd={async item => { await onChange(row.id, item); setPicking(null) }} />
      </div>
    </div>
  )
  return (
    <div className="flex flex-col gap-1.5" data-hook-sounds>
      <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: fg(0.45) }}>Sound effects in this hook</span>
      {sounds.length === 0 && <p className="text-[11px] leading-snug" style={{ color: fg(0.55) }}>You removed this hook&apos;s sound effects.</p>}
      {sounds.map(s => (
        <div key={s.id} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg" style={{ border: `1px solid ${fg(0.12)}` }} data-hook-sound={s.id}>
          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold" style={{ color: fg(0.85) }}>{s.label}</span>
          {s.changed && <span className="shrink-0 text-[11px]" style={{ color: fg(0.5) }}>{s.was ? `was ${s.was}` : 'changed'}</span>}
          <button type="button" onClick={() => setPicking(s.id)} className="text-[12px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.85) }}>Change</button>
          <button type="button" onClick={() => onRemove(s.id)} className="text-[12px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.6) }}>Remove</button>
        </div>
      ))}
      {changed && (
        <button type="button" onClick={onOwn} className="self-start text-[12px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.7) }}>
          Back to the hook&apos;s own sounds
        </button>
      )}
    </div>
  )
}
