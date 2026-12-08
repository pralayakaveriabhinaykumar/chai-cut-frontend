'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'

const ACCENT = '#c8ff00'
const EXAMPLES = [
  'Premium agency ad: bold, fast, confident',
  'Calm cinematic documentary, few graphics',
  'Energetic and fun, lots of graphics and B-roll',
  'Clean tech explainer that shows how it works',
]

type Transcript = { status: 'none' | 'running' | 'ready' | 'failed'; progress: number | null; error: string | null }
type ProEdit = {
  id: string | null; status: 'none' | 'queued' | 'running' | 'done' | 'failed'; progress: number; stage: string | null
  error: string | null; prompt: string | null; created_at: string | null
  video_url?: string | null; frames_url?: string | null; result?: Record<string, unknown> | null
  takes?: number
  candidates?: { id: string; title: string | null; duration_ms: number | null; created_at: string; words_ready: boolean }[]
}

const secs = (ms: number | null) => (ms ? `${Math.round(ms / 1000)} s` : '')

export function ProEditShell({ videoId, title, durationMs }: { videoId: string; title: string; durationMs: number | null }) {
  const [words, setWords] = useState<Transcript | null>(null)
  const [edit, setEdit] = useState<ProEdit | null>(null)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [again, setAgain] = useState(false)
  // more takes edited into one with this video, in this order
  const [takes, setTakes] = useState<string[]>([])
  const [picking, setPicking] = useState(false)
  const started = useRef<number | null>(null)
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    const [w, e] = await Promise.all([
      fetch(`/api/videos/${videoId}/transcript`).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`/api/videos/${videoId}/pro-edit`).then(r => (r.ok ? r.json() : null)).catch(() => null),
    ])
    if (w) setWords(w)
    if (e) setEdit(e)
  }, [videoId])

  useEffect(() => { load() }, [load])
  const working = edit?.status === 'queued' || edit?.status === 'running'
  const reading = words?.status === 'running'
  useEffect(() => {
    if (!working && !reading) return
    const t = setInterval(() => { load(); tick(n => n + 1) }, 4000)
    return () => clearInterval(t)
  }, [working, reading, load])
  useEffect(() => {
    if (working && edit?.created_at) started.current = new Date(edit.created_at).getTime()
  }, [working, edit?.created_at])

  async function readWords() {
    setError(null)
    const r = await fetch(`/api/videos/${videoId}/transcript`, { method: 'POST' })
    if (!r.ok) setError((await r.json().catch(() => null))?.error ?? 'Could not start reading the words.')
    load()
  }

  async function start() {
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/api/videos/${videoId}/pro-edit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, takes }) })
      const body = await r.json().catch(() => null)
      if (!r.ok) setError(body?.error ?? 'Could not start the edit.')
      else { setEdit(body); setAgain(false) }
    } finally { setBusy(false) }
  }

  const elapsed = started.current ? Math.max(0, Math.round((Date.now() - started.current) / 1000)) : 0
  const minutes = durationMs ? Math.max(8, Math.round((durationMs / 1000) * 0.25)) : 15
  const result = edit?.result as { look?: { name?: string; format?: Record<string, string> }; length_s?: number; seconds?: number; scenes?: number; broll?: number } | undefined
  const showForm = !working && (edit?.status !== 'done' || again)

  return (
    <div className="min-h-screen w-full bg-[#0b0b0e] text-white">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div className="flex items-center gap-3">
          <Link href={`/videos/${videoId}`} className="rounded-lg px-2 py-1 text-sm text-white/60 hover:bg-white/5 hover:text-white">← Back</Link>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">Pro edit <span className="ml-2 rounded-full px-2 py-0.5 align-middle text-[11px] font-semibold text-black" style={{ background: ACCENT }}>QA</span></h1>
            <p className="truncate text-sm text-white/50">{title}</p>
          </div>
        </div>

        {words && words.status !== 'ready' && (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <p className="text-sm font-medium">First, the video&apos;s words</p>
            <p className="mt-1 text-sm text-white/55">
              {words.status === 'running' ? `Reading what is said… ${words.progress ?? 0}%` : words.status === 'failed' ? (words.error ?? 'Reading the words failed.') : 'The edit is built from what is said. Read the words first (about a minute).'}
            </p>
            {words.status !== 'running' && (
              <button onClick={readWords} className="mt-3 rounded-xl px-4 py-2 text-sm font-semibold text-black" style={{ background: ACCENT }}>Read the words</button>
            )}
          </div>
        )}

        {showForm && (
          <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <label htmlFor="pro-edit-prompt" className="text-sm font-medium">How should it be edited? <span className="text-white/40">(optional)</span></label>
            <textarea id="pro-edit-prompt" value={prompt} onChange={e => setPrompt(e.target.value)} maxLength={800} rows={3}
              placeholder="Leave empty and the AI decides from the video. Or say the style, the mood, the length…"
              className="w-full resize-none rounded-xl border border-white/10 bg-black/40 p-3 text-sm outline-none placeholder:text-white/30 focus:border-white/30" />
            <div className="flex flex-col gap-2 rounded-xl border border-white/10 bg-black/20 p-3">
              <p className="text-sm font-medium">Takes <span className="text-white/40">— several clips edited into one video</span></p>
              <p className="text-xs text-white/55">1. This video</p>
              {takes.map((t, i) => {
                const c = edit?.candidates?.find(x => x.id === t)
                return (
                  <div key={t} className="flex items-center gap-2 text-xs text-white/75">
                    <span className="min-w-0 flex-1 truncate">{i + 2}. {c?.title ?? 'Video'} <span className="text-white/40">{secs(c?.duration_ms ?? null)}{c && !c.words_ready ? ' · words read when you start' : ''}</span></span>
                    {i > 0 && <button onClick={() => setTakes(ts => { const n = [...ts]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n })} className="rounded px-1.5 py-0.5 hover:bg-white/10" aria-label="Move up">↑</button>}
                    <button onClick={() => setTakes(ts => ts.filter(x => x !== t))} className="rounded px-1.5 py-0.5 hover:bg-white/10" aria-label="Remove">✕</button>
                  </div>
                )
              })}
              {!picking ? (
                <button onClick={() => setPicking(true)} disabled={!edit?.candidates?.length}
                  className="self-start rounded-lg border border-white/15 px-3 py-1.5 text-xs text-white/80 hover:border-white/35 disabled:opacity-40">
                  + Add more takes
                </button>
              ) : (
                <div className="max-h-56 overflow-y-auto rounded-lg border border-white/10">
                  {(edit?.candidates ?? []).map(c => (
                    <label key={c.id} className="flex cursor-pointer items-center gap-3 border-b border-white/5 px-3 py-2 text-xs last:border-0 hover:bg-white/5">
                      <input type="checkbox" checked={takes.includes(c.id)} onChange={e => setTakes(ts => e.target.checked ? [...ts, c.id] : ts.filter(x => x !== c.id))} />
                      <span className="min-w-0 flex-1 truncate">{c.title ?? 'Video'}</span>
                      <span className="text-white/40">{secs(c.duration_ms)}{c.words_ready ? '' : ' · words not read yet'}</span>
                    </label>
                  ))}
                  <button onClick={() => setPicking(false)} className="w-full px-3 py-2 text-xs text-white/70 hover:bg-white/5">Done</button>
                </div>
              )}
              {takes.length > 0 && <p className="text-[11px] text-white/40">The AI keeps the best version of each line across the takes and drops repeats and retakes.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map(x => (
                <button key={x} onClick={() => setPrompt(x)} className="rounded-full border border-white/10 px-3 py-1 text-xs text-white/70 hover:border-white/30 hover:text-white">{x}</button>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <button onClick={start} disabled={busy || words?.status !== 'ready'}
                className="rounded-xl px-5 py-2.5 text-sm font-semibold text-black disabled:opacity-40" style={{ background: ACCENT }}>
                {busy ? 'Starting…' : 'Start Pro edit'}
              </button>
              <span className="text-xs text-white/45">Takes about {minutes} minutes. You can leave this page.</span>
            </div>
          </div>
        )}

        {working && edit && (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-medium">{edit.stage ?? (edit.status === 'queued' ? 'Waiting for a free editor…' : 'Working…')}</p>
              <p className="text-xs tabular-nums text-white/45">{edit.progress}% · {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</p>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.max(3, edit.progress)}%`, background: ACCENT }} />
            </div>
            {edit.prompt && <p className="mt-3 text-xs text-white/45">Prompt: {edit.prompt}</p>}
            {(edit.takes ?? 1) > 1 && <p className="mt-1 text-xs text-white/45">{edit.takes} takes edited into one</p>}
          </div>
        )}

        {edit?.status === 'failed' && !again && (
          <div className="rounded-2xl border border-red-400/30 bg-red-500/10 p-4">
            <p className="text-sm">{edit.error}</p>
            <button onClick={() => setAgain(true)} className="mt-3 rounded-xl border border-white/20 px-4 py-2 text-sm hover:bg-white/5">Try again</button>
          </div>
        )}

        {edit?.status === 'done' && edit.video_url && !again && (
          <div className="flex flex-col items-center gap-4">
            <video src={edit.video_url} controls playsInline className="max-h-[75vh] w-auto max-w-full rounded-2xl bg-black" />
            <div className="flex flex-wrap items-center justify-center gap-3">
              <a href={edit.video_url} download className="rounded-xl px-5 py-2.5 text-sm font-semibold text-black" style={{ background: ACCENT }}>Download</a>
              <button onClick={() => { setAgain(true); setPrompt('') }} className="rounded-xl border border-white/20 px-4 py-2.5 text-sm hover:bg-white/5">Make another edit</button>
            </div>
            <p className="text-center text-xs text-white/45">
              {result?.look?.name ? `Look: ${result.look.name}` : ''}{result?.length_s ? ` · ${Math.round(result.length_s)} s` : ''}
              {typeof result?.scenes === 'number' ? ` · ${result.scenes} graphics` : ''}{typeof result?.broll === 'number' ? ` · ${result.broll} B-roll` : ''}
              {result?.seconds ? ` · made in ${Math.round(result.seconds / 60)} min` : ''}
              {edit.prompt ? ` · prompt: ${edit.prompt}` : ''}
            </p>
          </div>
        )}

        {error && <p className="text-sm text-red-300">{error}</p>}
      </div>
    </div>
  )
}
