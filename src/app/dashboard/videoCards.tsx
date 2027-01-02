'use client'

// The dashboard's video cards and their questions, shared by the dashboard (page.tsx) and a Pro edit's folder (pro-edit/[folderId])

import { Spinner } from '@/components/ui/spinner'
import { useState, useEffect, useRef } from 'react'
import { type CreditsInfo } from '@/lib/useCredits'
import { CAPTION_CREDITS_PER_MINUTE, EXPORT_CREDITS_PER_MINUTE } from '@/lib/credits'
import { ASK_AI_CREDITS, CLIP_CREDITS } from '@/lib/aiLimits'
import { canKeep, expiresLabel, expiresSoon } from '@/lib/expiry'
import type { Video } from '@chai-cut/shared'
import { preparingLabel } from '@chai-cut/shared'
import { FillButtonContent } from '@/components/ui/fill-button'
import { useSmoothPct } from '@/lib/useSmoothPct'
import { AlertCard } from '@/components/notices/Notices'
import { watchActivity } from '@/components/notices/store'
import type { ProFolder } from '@/lib/proFolders'
import { friendlyError } from '@/lib/friendlyError'

export type DashVideo = Video & { video_url?: string | null; clip_count?: number; error?: string | null
  /** Its picture (the worker's jobs/poster.ts), when it has one: shown instead of loading the video */
  poster_url?: string | null
  /** How many of its clips were cut by hand (the rest the AI's); null: not known ("Open clips" asks AI or Manual then) */
  manual_clip_count?: number | null
  /** A link import: how much of the file is in (getting) or saved (saving), and its size — the import card's MB, speed, time left */
  download_bytes?: number | null
  download_total?: number | null
  /** A link import: 'Google Drive' / 'Dropbox' */
  link_from?: string | null
  /** When it is deleted (plans v2, 2026-11-21: Trial 7 days, plans 30): null when it never is (kept, or expiry off) */
  expires_at?: string | null
  /** Pro's ★ Keep: it never expires */
  kept?: boolean
  /** Seen only inside its Pro edit's folder (lib/proFolders.ts) */
  folder_only?: boolean }

// Videos uploaded before titles existed fall back to their position in the list
export function displayTitle(v: DashVideo, index: number) {
  return v.title?.trim() || `Video ${index}`
}

// Closes a popover on outside click or Escape
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open, close])
  return ref
}

/** A video that couldn't be processed, run again (null: started; else what went wrong) */
export async function retryVideo(id: string): Promise<string | null> {
  const res = await fetch(`/api/videos/${id}/retry`, { method: 'POST' }).catch(() => null)
  if (!res?.ok) return (res ? (await res.json().catch(() => ({}))).error : null) ?? 'Couldn’t start it again. Please try once more.'
  watchActivity()
  return null
}
/** ★ Keep on or off (null: done; else what went wrong) */
export async function keepVideo(id: string, keep: boolean): Promise<string | null> {
  const res = await fetch(`/api/videos/${id}/keep`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keep }) }).catch(() => null)
  if (!res?.ok) return (res ? (await res.json().catch(() => ({}))).error : null) ?? 'Couldn’t change it. Please try again.'
  return null
}

export function VideoCard({ video, title, selecting, selected, onToggle, onRename, onDelete, onOpen, onGo, onRetry, plan, onKeep, inStrip = false, spot = false }: {
  video: DashVideo
  title: string
  /** Its import is the one shown on the upload strip above, with its bar: the card says so, without a second bar
      (user, 2026-12-02: "do we really need 2 loading bars? keep the top one") */
  inStrip?: boolean
  /** Picked out ("See why"): a short glow */
  spot?: boolean
  /** The account's plan: the Trial is flagged in its last 2 days, the plans in their last 3; Pro can ★ Keep */
  plan: string | null
  /** ★ Keep on or off (null: done; else what went wrong) */
  onKeep: (keep: boolean) => Promise<string | null>
  /** "Make clips": asks AI edit or manual edit, then opens the clip board */
  onOpen: () => void
  /** "Open clips": straight to the clip board that has them — the AI's or the ones cut by hand */
  onGo: (mode: 'ai' | 'manual') => void
  /** Select mode: the whole card toggles its tick; rename, delete and "Make clips" step aside */
  selecting: boolean
  selected: boolean
  onToggle: () => void
  onRename: (title: string) => void
  onDelete: () => void
  /** A video that couldn't be processed: run it again (null: started; else what went wrong) */
  onRetry: () => Promise<string | null>
}) {
  // Try again on a failed video (user, 2026-11-11): busy while it asks, and why it couldn't, if it couldn't
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  async function retry() {
    if (retrying) return
    setRetrying(true); setRetryError(null)
    const problem = await onRetry()
    setRetrying(false)
    if (problem) setRetryError(problem)
  }
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(title)
  // Expiry (plans v2, 2026-11-21): flagged in its last days, with Download all and (Pro) ★ Keep
  const soon = video.status === 'ready' && !video.kept && expiresSoon(video.expires_at, plan)
  // (only where videos expire: a kept one, or one with a date — expiry off, there is nothing to keep)
  const keepable = canKeep(plan) && video.status === 'ready' && (!!video.kept || !!video.expires_at)
  const [keepBusy, setKeepBusy] = useState(false)
  const [expiryNote, setExpiryNote] = useState<string | null>(null)
  async function toggleKeep(e: { stopPropagation: () => void }) {
    e.stopPropagation()
    if (keepBusy) return
    setKeepBusy(true); setExpiryNote(null)
    const problem = await onKeep(!video.kept)
    setKeepBusy(false)
    if (problem) setExpiryNote(problem)
  }
  // Every exported clip of it, one after another, each named after its clip (/api/clips/[id]/download)
  async function downloadAll(e: { stopPropagation: () => void }) {
    e.stopPropagation()
    setExpiryNote(null)
    const res = await fetch(`/api/videos/${video.id}/exports`).catch(() => null)
    const list: Array<{ id: string; title: string | null }> = res?.ok ? (await res.json().catch(() => ({}))).clips ?? [] : []
    if (!res?.ok) { setExpiryNote('Couldn’t get the clips. Please try again.'); return }
    if (!list.length) { setExpiryNote('No exported clips yet. Export them on the clip board first.'); return }
    list.forEach((c, i) => setTimeout(() => {
      const a = document.createElement('a')
      a.href = `/api/clips/${c.id}/download?name=${encodeURIComponent(c.title || `Clip ${i + 1}`)}`
      a.rel = 'noopener'
      document.body.appendChild(a); a.click(); a.remove()
    }, i * 900))
    setExpiryNote(`Downloading ${list.length} clip${list.length === 1 ? '' : 's'}…`)
  }
  // (user, 2026-11-11: "clicking the video does nothing") the picture and the name open it too, as Make clips —
  // only a ready video, not while selecting (the card ticks) or renaming. A press that ends a rename (its box
  // loses focus on the press, so by the click it's closed) only saves the name: it doesn't open the video too
  const ended = useRef(false)
  const canOpen = video.status === 'ready' && !selecting && !renaming
  // "Open clips" (user, 2026-12-01: the menu every time a video has clips, even when one kind has none — it never
  // jumps straight into a board): AI edits · n, Manual edits · n (0 shown greyed, still opens that board to start
  // there), + Make new clips. Counts not known (an older video): the same menu without the numbers. A new video, no
  // clips yet: Make clips asks AI or Manual, as before
  const total = video.clip_count ?? 0
  const manualN = video.manual_clip_count ?? null
  const known = total > 0 && manualN !== null
  const aiN = known ? Math.max(0, total - (manualN ?? 0)) : 0
  const hasClips = total > 0
  const [menu, setMenu] = useState(false)
  const menuRef = useDismiss(menu, () => setMenu(false))
  // (Select turned on, or the video stops being ready: the menu closes — its button is gone)
  useEffect(() => { if (selecting || video.status !== 'ready') setMenu(false) }, [selecting, video.status])
  function open() {
    if (!hasClips) { onOpen(); return }
    setMenu(m => !m)
  }
  const openProps = video.status === 'ready' && !selecting ? {
    onPointerDown: () => { ended.current = renaming },
    onClick: () => { if (ended.current) { ended.current = false; return } if (!renaming) open() },
  } : {}
  // Keep the first signed URL — polling returns a fresh signature every 3s,
  // which would otherwise reload the thumbnail each time
  const [thumbSrc, setThumbSrc] = useState<string | null>(null)
  const [thumbLoaded, setThumbLoaded] = useState(false)
  const [thumbFailed, setThumbFailed] = useState(false)
  // Its kept picture (user, 2026-11-11: one small JPEG, not the whole video — jobs/poster.ts). The first link is
  // kept, as the video's; a picture that won't load gives way to the video's frame, as before pictures
  const [posterSrc, setPosterSrc] = useState<string | null>(null)
  const [posterFailed, setPosterFailed] = useState(false)
  useEffect(() => {
    if (!posterSrc && !posterFailed && video.status === 'ready' && video.poster_url) setPosterSrc(video.poster_url)
  }, [posterSrc, posterFailed, video.status, video.poster_url])
  const usePoster = !!posterSrc && !posterFailed
  useEffect(() => {
    // (no picture: the video's frame at 1 s, as before)
    if (usePoster || video.poster_url && !posterFailed) return
    if (!thumbSrc && !thumbFailed && video.status === 'ready' && video.video_url) setThumbSrc(`${video.video_url}#t=1`)
  }, [usePoster, posterFailed, thumbSrc, thumbFailed, video.status, video.video_url, video.poster_url])

  const ready = video.status === 'ready'
  // (counts up a percent at a time between the checks, user 2026-11-19: it used to jump 5 → 15 → 27)
  const pct = Math.floor(useSmoothPct(video.status === 'transcribing' ? (video.download_progress ?? 0) : 0))
  // A video fetched from a Drive or Dropbox link: the worker's steps (its lib/linkProgress.ts — keep in step):
  // the file comes in 5 → 50, is checked at 51, is saved to storage 52 → 95, then 96 until it's ready.
  // (user, 2026-11-11) one plain journey: getting it, checking it, saving it — no "Transcribing" it never reached
  // (user, 2026-11-12) the bar used to stop at 47% "Checking" for the whole save: it now moves through it
  const stageLabel =
    pct < 5   ? 'Starting…' :
    pct <= 50 ? `Getting your video · ${pct}%` :
    pct < 52  ? 'Checking your video…' :
    pct < 96  ? `Saving your video · ${pct}%` : 'Almost ready…'

  const created = new Date(video.created_at)
  const dateStr = created.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric',
    ...(created.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  })
  const clips = video.clip_count ?? 0
  const clipLabel = clips === 0 ? 'No clips yet' : `${clips} clip${clips === 1 ? '' : 's'}`
  const durationLabel = video.duration_ms ? formatDuration(video.duration_ms) : null

  function commitRename() {
    const next = draft.trim()
    setRenaming(false)
    if (next && next !== title) onRename(next)
    else setDraft(title)
  }

  return (
    <div
      id={`vcard-${video.id}`}
      className={`vcard${ready ? ' is-ready' : ''}${selecting ? ' is-selecting' : ''}${selected ? ' is-selected' : ''}${menu ? ' has-menu' : ''}${spot ? ` is-spot${video.status === 'failed' ? ' is-spot-failed' : ''}` : ''}`}
      {...(selecting ? {
        role: 'checkbox',
        'aria-checked': selected,
        'aria-label': `Select ${title}`,
        tabIndex: 0,
        onClick: onToggle,
        onKeyDown: (e: React.KeyboardEvent) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onToggle() } },
      } : {})}
    >
      {selecting && (
        <span className="vcard-check" aria-hidden="true">
          {selected && (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
      )}
      <div className={`vcard-thumb${canOpen ? ' is-openable' : ''}`} {...openProps}>
        {!thumbLoaded && (
          <div className="vcard-placeholder">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="2" y="4" width="20" height="16" rx="3" stroke="currentColor" strokeWidth="1.5" />
              <path d="M10 9v6l5-3-5-3z" fill="currentColor" />
            </svg>
          </div>
        )}
        {usePoster && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={posterSrc!} alt="" draggable={false} decoding="async" className="vcard-poster"
            onLoad={() => setThumbLoaded(true)}
            onError={() => { setPosterFailed(true); setThumbLoaded(false) }}
            style={{ opacity: thumbLoaded ? 1 : 0 }} />
        )}
        {!usePoster && thumbSrc && (
          <video
            src={thumbSrc}
            preload="metadata"
            muted
            playsInline
            disablePictureInPicture
            onLoadedData={() => setThumbLoaded(true)}
            onError={() => { setThumbFailed(true); setThumbSrc(null) }}
            style={{ opacity: thumbLoaded ? 1 : 0 }}
          />
        )}

        {/* Waiting for the worker — or being turned into an MP4 (an AVI, WMV, MTS… upload), its percent as it goes */}
        {video.status === 'uploaded' && !inStrip && (
          <div className="vcard-overlay"><Spinner />{preparingLabel(video.download_progress)}</div>
        )}
        {inStrip && (video.status === 'uploaded' || video.status === 'transcribing') && (
          <div className="vcard-overlay vcard-overlay-quiet"><Spinner />Importing…</div>
        )}
        {/* A link import that's in, waiting for the OK on its credits (asked on the upload strip above) */}
        {video.status === 'awaiting_ok' && (
          <div className="vcard-overlay">Imported · confirm the credits above to start</div>
        )}
        {video.status === 'transcribing' && !inStrip && (
          <div className="vcard-overlay">
            {stageLabel}
            <div className="dash-progress"><div style={{ width: `${Math.max(4, pct)}%` }} /></div>
          </div>
        )}
        {/* Couldn't be processed: why (what the worker wrote for the user, else a plain line) and what to do —
            Try again (a link's sharing fixed, a hiccup), or Remove (user, 2026-11-11: it said why, not what next) */}
        {video.status === 'failed' && (
          <div className="vcard-overlay is-failed" onClick={selecting ? undefined : e => e.stopPropagation()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
            <span className="vcard-failed-text" role="status">{retryError || video.error || 'Something went wrong on our side while reading it. Try again, or remove it.'}</span>
            {!selecting && (
              <span className="vcard-failed-actions">
                <button type="button" className="vcard-failed-btn" data-tone="primary" onClick={retry} disabled={retrying}>
                  {retrying ? <><Spinner />Starting…</> : 'Try again'}
                </button>
                <button type="button" className="vcard-failed-btn" onClick={onDelete} disabled={retrying}>Remove</button>
              </span>
            )}
          </div>
        )}


        {/* Pointed at: a soft shade — the picture opens the video (under the chips: they stay clear). (No play mark:
            user, 2026-11-11) */}
        {canOpen && <span className="vcard-hover" aria-hidden="true" />}
        {/* On the picture only how many clips it has (the date and length are under its name) */}
        {ready && (
          <span className="vcard-chip vcard-clips">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="6" cy="6" r="3" stroke="currentColor" strokeWidth="2" /><circle cx="6" cy="18" r="3" stroke="currentColor" strokeWidth="2" />
              <path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            {clipLabel}
          </span>
        )}
      </div>

      {/* Quick actions: frosted pill in the thumbnail's top-right corner */}
      {!selecting && <div className="vcard-actions" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <button
          type="button"
          className="vcard-action"
          aria-label={`Rename ${title}`}
          onClick={() => { setDraft(title); setRenaming(true) }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 20h4L18.5 9.5a2.12 2.12 0 0 0-3-3L5 17v3z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            <path d="M13.5 8.5l2 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          className="vcard-action is-danger"
          aria-label={`Delete ${title}`}
          onClick={onDelete}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>}

      <div className="vcard-info">
        <div className="vcard-text">
          {renaming ? (
            <input
              className="vcard-rename"
              autoFocus
              maxLength={120}
              aria-label="Video title"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onClick={e => e.stopPropagation()}
              onFocus={e => e.target.select()}
              onBlur={commitRename}
              onKeyDown={e => {
                e.stopPropagation()
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') { setDraft(title); setRenaming(false) }
              }}
            />
          ) : (
            <p className={`vcard-title${canOpen ? ' is-openable' : ''}`} {...openProps}>{title}</p>
          )}
          {/* (user, 2026-11-11) when it was added and how long it is, under its name — the picture stays clear */}
          <p className="vcard-meta">
            <span>{dateStr}</span>
            {durationLabel && <><span className="vcard-meta-dot" aria-hidden="true">·</span><span>{durationLabel}</span></>}
            {/* Pro: ★ Keep on any ready video (it never expires); lit when kept */}
            {keepable && !selecting && (
              <button type="button" className={`vcard-keep${video.kept ? ' is-kept' : ''}`} onClick={toggleKeep} disabled={keepBusy}
                aria-pressed={!!video.kept} title={video.kept ? 'Kept for good. Press to let it expire again (it gets 7 more days)' : 'Keep this video for good (it still counts in your storage)'}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill={video.kept ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></svg>
                {video.kept ? 'Kept' : 'Keep'}
              </button>
            )}
          </p>
          {soon && video.expires_at && !selecting && (
            <div className="vcard-expiry" role="status">
              <span className="vcard-expiry-tag">{expiresLabel(video.expires_at)}</span>
              {(video.clip_count ?? 0) > 0 && <button type="button" className="vcard-expiry-btn" onClick={downloadAll}>Download all</button>}
            </div>
          )}
          {expiryNote && <p className="vcard-expiry-note" role="status">{expiryNote}</p>}
        </div>
        {/* The only way into the clip picker, so a stray click on the card doesn't navigate */}
        {ready && !selecting && (
          <div ref={menuRef} className="vcard-open-wrap">
            <button type="button" onClick={open} className="vcard-open fill-btn fill-btn-sm"
              aria-haspopup={hasClips ? 'menu' : 'dialog'} aria-expanded={hasClips ? menu : undefined}
              aria-label={hasClips ? `Open the clips of ${title}` : `Make clips from ${title}`}>
              {hasClips ? <FillButtonContent>Open clips</FillButtonContent> : <FillButtonContent icon="scissors">Make clips</FillButtonContent>}
            </button>
            {menu && (
              <div className="dash-popover vcard-menu" role="menu" aria-label={`Clips of ${title}`}
                onKeyDown={e => {
                  if (e.key === 'Escape') { e.stopPropagation(); setMenu(false); return }
                  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
                  e.preventDefault()
                  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
                  const i = items.indexOf(document.activeElement as HTMLButtonElement)
                  items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
                }}>
                <button type="button" role="menuitem" className="dash-menu-item" autoFocus onClick={() => { setMenu(false); onGo('ai') }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" /></svg>
                  <span className="vcard-menu-label">AI edits</span>{known && <span className="vcard-menu-n" data-zero={aiN === 0 || undefined}>{aiN}</span>}
                </button>
                <button type="button" role="menuitem" className="dash-menu-item" onClick={() => { setMenu(false); onGo('manual') }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12" /></svg>
                  <span className="vcard-menu-label">Manual edits</span>{known && <span className="vcard-menu-n" data-zero={manualN === 0 || undefined}>{manualN}</span>}
                </button>
                <span className="vcard-menu-line" aria-hidden="true" />
                <button type="button" role="menuitem" className="dash-menu-item" onClick={() => { setMenu(false); onOpen() }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                  <span className="vcard-menu-label">Make new clips</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// Confirms deleting one video (from its card) or several (from Select), then deletes them together
export function DeleteDialog({ items, folders = [], onClose, onDeleted }: {
  /** The Pro edits: one that began with a video being deleted goes with it, which is said */
  folders?: ProFolder[]
  items: { id: string; title: string; clipCount: number }[]
  onClose: () => void
  onDeleted: (ids: string[]) => void
}) {
  const one = items.length === 1
  const ends = folders.filter(f => f.starts.some(id => items.some(it => it.id === id)))
  const clipCount = items.reduce((n, it) => n + it.clipCount, 0)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !deleting) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [deleting, onClose])

  async function confirm() {
    setDeleting(true)
    setError(null)
    try {
      const ids = items.map(it => it.id)
      const res = await fetch('/api/videos', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Delete failed')
      onDeleted(ids)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed')
      setDeleting(false)
    }
  }

  return (
    <div className="dash-modal-backdrop" onClick={() => { if (!deleting) onClose() }}>
      <div className="dash-modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-title" onClick={e => e.stopPropagation()}>
        <h2 id="delete-title">{one ? <>Delete &ldquo;{items[0].title}&rdquo;?</> : `Delete ${items.length} videos?`}</h2>
        <p>
          This permanently removes {one ? 'the video' : `${items.length} videos`}
          {clipCount > 0 ? ` and ${one ? 'its' : 'their'} ${clipCount} clip${clipCount === 1 ? '' : 's'}` : ''}.
          This can&apos;t be undone.
        </p>
        {ends.length > 0 && (
          <p className="dash-modal-also">
            {ends.length === 1 ? <>The Pro edit &ldquo;{ends[0].name}&rdquo; was</> : <>{ends.length} Pro edits were</>} started with {one ? 'this video' : 'one of these'}, so {ends.length === 1 ? 'its chat and finished video are' : 'their chats and finished videos are'} deleted too.
          </p>
        )}
        {error && <AlertCard className="mb-4" symbol="trash" title="Couldn’t delete" detail={friendlyError(error)} />}
        <div className="dash-modal-actions">
          <button className="dash-btn" onClick={onClose} disabled={deleting} autoFocus>Cancel</button>
          <button className="dash-btn dash-btn-danger" onClick={confirm} disabled={deleting}>
            {deleting ? <><Spinner /> Deleting</> : one ? 'Delete' : `Delete ${items.length} videos`}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Before the clip board: how the user wants to make clips. AI edit — AI finds the best moments
 * and makes the clips; Manual edit — they pick the moments themselves. Either opens the clip board
 * (its loading screen first), which points at the matching tools (?start=ai | manual).
 * The header shows which video (its first frame, length and name). Each option is a card with a
 * small moving picture of how it works (styles: .emd-* in dashboard.css): AI's strip has the
 * best moments light up one after another; Manual's has a stretch held between two handles with
 * the playhead running through it. Esc, the ✕ or a click outside closes it (the video stays).
 */
export function EditModeDialog({ videoId, title, videoUrl, posterUrl, durationMs, credits, onClose, onPick }: {
  videoId: string
  title: string
  videoUrl?: string | null
  /** Its kept picture (jobs/poster.ts): shown instead of loading the video, when it has one */
  posterUrl?: string | null
  durationMs?: number | null
  /** The balance, when credits are on: the cards then say what each way costs */
  credits: CreditsInfo | null
  onClose: () => void
  onPick: (mode: 'ai' | 'manual') => void
}) {
  const [picked, setPicked] = useState<'ai' | 'manual' | null>(null)
  const [thumbOk, setThumbOk] = useState(false)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !picked) onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose, picked])
  // Reading is in the plan's hours, counted at upload: nothing more to pay here. A video that is being
  // read, or already read, says so.
  const [reading, setReading] = useState<'unknown' | 'paid' | 'unpaid'>('unknown')
  useEffect(() => {
    let live = true
    fetch(`/api/videos/${videoId}/transcript`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (live) setReading(d && (d.status === 'running' || d.status === 'ready') ? 'paid' : 'unpaid') })
      .catch(() => { if (live) setReading('unpaid') })
    return () => { live = false }
  }, [videoId])
  const pick = (mode: 'ai' | 'manual') => {
    if (picked) return
    setPicked(mode); onPick(mode)
  }
  // (user, 2026-12-02: smaller, less text — a line each, two ticks, the price in one line; only the AI is tagged)
  const options = [
    {
      mode: 'ai' as const, name: 'AI edit', tag: 'Recommended' as string | null, cta: 'AI editing',
      desc: 'AI picks the best moments and makes them into clips.',
      points: ['Best moments found for you', 'Captions and titles added'],
    },
    {
      mode: 'manual' as const, name: 'Manual edit', tag: null as string | null, cta: 'Manual editing',
      desc: 'Choose exactly where each clip starts and ends.',
      points: ['Scrub to any moment', 'Fine-tune in the editor'],
    },
  ]
  return (
    <div className="dash-modal-backdrop" onClick={() => { if (!picked) onClose() }}>
      <div className="dash-modal emd" role="dialog" aria-modal="true" aria-labelledby="emd-title" aria-describedby="emd-sub" onClick={e => e.stopPropagation()}>
        <div className="emd-head">
          <div className="emd-thumb" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><rect x="2" y="4" width="20" height="16" rx="3" stroke="currentColor" strokeWidth="1.6" /><path d="M10 9v6l5-3-5-3z" fill="currentColor" /></svg>
            {posterUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={posterUrl} alt="" draggable={false} onLoad={() => setThumbOk(true)} style={{ opacity: thumbOk ? 1 : 0 }} />
            ) : videoUrl && (
              <video src={`${videoUrl}#t=1`} preload="metadata" muted playsInline disablePictureInPicture
                onLoadedData={() => setThumbOk(true)} style={{ opacity: thumbOk ? 1 : 0 }} />
            )}
            {!!durationMs && <span className="emd-thumb-len">{formatDuration(durationMs)}</span>}
          </div>
          <div className="emd-head-text">
            <h2 id="emd-title">How do you want to make clips?</h2>
            <p id="emd-sub" className="emd-sub"><b title={title}>{title}</b></p>
          </div>
          <button type="button" className="emd-close" onClick={onClose} disabled={!!picked} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <div className="emd-options">
          {options.map((o, i) => (
            <button key={o.mode} type="button" className="emd-card" data-kind={o.mode} data-picked={picked === o.mode || undefined}
              disabled={!!picked && picked !== o.mode} onClick={() => pick(o.mode)} autoFocus={i === 0}>
              {/* How it works, as a picture. AI: one long video → AI → three finished vertical clips.
                  Manual: the video's timeline, a stretch picked between two handles, a pointer dragging one. */}
              <span className="emd-art" aria-hidden="true">
                {o.mode === 'ai' ? (
                  <span className="emd-flow">
                    <span className="emd-long"><i className="emd-play" /><span className="emd-long-bar"><b /></span></span>
                    <span className="emd-ai">
                      <svg width="16" height="16" viewBox="0 0 24 24"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z" fill="currentColor" /></svg>
                    </span>
                    <span className="emd-clips">
                      {[0, 1, 2].map(k => <span key={k} className="emd-clip" style={{ '--k': k } as React.CSSProperties}><i /><b /></span>)}
                    </span>
                  </span>
                ) : (
                  <span className="emd-trim">
                    <span className="emd-time">0:42 – 1:10</span>
                    <span className="emd-reel">
                      {Array.from({ length: 9 }, (_, k) => <i key={k} />)}
                      <span className="emd-sel"><b data-side="in" /><b data-side="out" /></span>
                      <span className="emd-ph" />
                    </span>
                    <svg className="emd-cursor" width="18" height="18" viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.6L10 19z" fill="currentColor" stroke="#0a0a0a" strokeWidth="1.2" strokeLinejoin="round" /></svg>
                  </span>
                )}
              </span>
              <span className="emd-body">
                <span className="emd-name">{o.name}{o.tag && <span className="emd-tag">{o.tag}</span>}</span>
                <span className="emd-desc">{o.desc}</span>
                <span className="emd-points">
                  {o.points.map(p => (
                    <span key={p}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                      {p}
                    </span>
                  ))}
                </span>
                {credits && (o.mode === 'ai' ? (
                  <span className="emd-cost" title={reading === 'paid' ? 'This video is already read. Each AI clip includes its export.' : 'Each AI clip includes its export.'}>
                    <b>{CLIP_CREDITS} credits</b> a clip · Ask AI <b>{ASK_AI_CREDITS}</b> a search
                  </span>
                ) : (
                  <span className="emd-cost" title="Cutting and editing are free. Captions and export are counted per minute of the clip.">
                    Cutting <b>free</b> · Captions <b>{CAPTION_CREDITS_PER_MINUTE}</b> · Export <b>{EXPORT_CREDITS_PER_MINUTE}</b> a min
                  </span>
                ))}
              </span>
              <span className="emd-cta">
                {picked === o.mode ? <><Spinner />Opening…</> : <>{o.cta}
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></>}
              </span>
            </button>
          ))}
        </div>

        <p className="emd-foot">
          {credits && <><b>{credits.balance.toLocaleString('en-IN')} credits</b> left · </>}
          You can switch any time on the clip board
        </p>
      </div>
    </div>
  )
}

export function formatDuration(ms: number) {
  const total = Math.round(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}
