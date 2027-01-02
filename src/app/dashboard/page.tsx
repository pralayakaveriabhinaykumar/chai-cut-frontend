'use client'

import { Spinner } from '@/components/ui/spinner'
import { BrandTagIcon } from '@/components/brand/BrandTagIcon'
import { openBrandKits } from '@/components/brand/brandKitsEvents'
import { preloadMascot } from '@/components/ui/mascot'
import './dashboard.css'
import { useState, useEffect, useRef, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { SPOT_VIDEO } from '@/lib/notices'
import { usePolling } from '@/lib/usePolling'
import { useCredits } from '@/lib/useCredits'
import { CreditsBadge } from '@/components/ui/credits-badge'
import { isTopPlan } from '@/lib/plans'
import { formatStorage } from '@/lib/storage'
import { UPLOAD_VIDEO_ACCEPT, UPLOAD_VIDEO_EXTENSIONS, UPLOAD_FORMATS_TEXT, notAVideoMessage } from '@chai-cut/shared'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { AccountMenu } from '@/components/ui/account-menu'
import { DashSkeleton } from './DashSkeleton'
import { FillButtonContent } from '@/components/ui/fill-button'
import { useVideoUpload, formatBytes, uploadPace } from '@/modules/upload/useVideoUpload'
import { useSmoothPct } from '@/lib/useSmoothPct'
import { AlertCard, FieldMessage } from '@/components/notices/Notices'
import { AccountBanner } from '@/components/notices/AccountBanner'
import { watchActivity } from '@/components/notices/store'
import { Clapperboard, LayoutTemplate } from 'lucide-react'
import type { Currency } from '@/lib/currency'
import { newUploadId, uploadIdHeaders } from '@/lib/uploadId'
import { FolderCard } from './FolderCard'
import { folderHref, folderWith, type ProFolder } from '@/lib/proFolders'
import { keepVideo, retryVideo, type DashVideo, displayTitle, useDismiss, VideoCard, DeleteDialog, EditModeDialog } from './videoCards'

const RAWEDIT_URL = `${process.env.NEXT_PUBLIC_B2B_URL || 'https://b2b.shortcutapp.in'}/rawedit`

type SortKey = 'newest' | 'oldest' | 'name'
interface PlanInfo {
  /** Rupees or dollars, once the account has paid (null: not yet) */
  currency?: Currency | null
  plan: string
  planName: string
  /** The plan's storage (plans v2, 2026-11-21: GB held, not a count of videos) */
  storageGb: number
  storageBytes: number
  maxFileSizeBytes: number
  maxFileSizeGb: number
  autoCaption: boolean
  usage: { videos: number; clips: number; storageBytes: number }
}

export default function DashboardPage() {
  // (the clip board's and the editing board's loaders have the mascot: their pictures are
  // fetched now, so they show at once — the dashboard is where people come from)
  preloadMascot('clipboard')
  preloadMascot('editor')
  const router = useRouter()
  const [videos, setVideos] = useState<DashVideo[]>([])
  // Pro edits, each a folder with its clips (server: PRO_FOLDERS; off, there are none)
  const [folders, setFolders] = useState<ProFolder[]>([])
  const [loading, setLoading] = useState(true)
  const [planInfo, setPlanInfo] = useState<PlanInfo | null>(null)

  const [query, setQuery] = useState('')
  // A video picked out ("See why" on an alert, or /dashboard?video=…): scrolled to and glowing a moment
  const [spotId, setSpotId] = useState<string | null>(null)
  useEffect(() => {
    const take = (id: string | null) => {
      if (!id) return
      setSpotId(id)
      // (the address tidied, so a reload doesn't pick it out again)
      const q = new URLSearchParams(window.location.search)
      if (q.has('video')) { q.delete('video'); window.history.replaceState(window.history.state, '', window.location.pathname + (q.toString() ? `?${q}` : '')) }
    }
    take(new URLSearchParams(window.location.search).get('video'))
    const onSpot = (e: Event) => take((e as CustomEvent<string>).detail ?? null)
    window.addEventListener(SPOT_VIDEO, onSpot)
    return () => window.removeEventListener(SPOT_VIDEO, onSpot)
  }, [])
  const [sort, setSort] = useState<SortKey>('newest')
  // Videos waiting for the delete confirmation (one from a card, or several from Select)
  const [pendingDelete, setPendingDelete] = useState<{ video: DashVideo; title: string }[] | null>(null)
  // Select mode: tick several videos, then delete them together
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const [dragOver, setDragOver] = useState(false)
  const dragDepth = useRef(0)
  // Resumable upload straight to storage (see useVideoUpload); problems before it starts
  // (wrong type, too big, plan full) show in uploadError
  // "Make clips" first asks how: AI edit or manual edit. A finished upload doesn't ask: the new
  // video just appears in the list (the user picks Make clips when they want)
  const [choosing, setChoosing] = useState<{ id: string; title: string; videoUrl?: string | null; posterUrl?: string | null; durationMs?: number | null } | null>(null)
  // (the reading is paid for as the upload finishes — the balance looked at again then, user 2026-11-18)
  // Pro edit (the chat at /pro-edit) where it is switched on (PRO_EDIT=on: QA)
  const [proEdit, setProEdit] = useState(false)
  useEffect(() => { fetch('/api/pro-edit?check=1').then(r => setProEdit(r.ok)).catch(() => {}) }, [])
  // Ready templates: a test page that is only on a local dev server (server/dev/readyTemplates.ts)
  const [readyTemplates, setReadyTemplates] = useState(false)
  useEffect(() => { if (process.env.NODE_ENV === 'development') fetch('/api/dev/ready-templates?check=1').then(r => setReadyTemplates(r.ok)).catch(() => {}) }, [])
  const upload = useVideoUpload((_id, paid) => { fetchVideos(); fetchPlan(); if (paid) applyCredits(paid); else refreshCredits(); watchActivity() })
  const uploading = upload.state.phase === 'uploading' || upload.state.phase === 'finishing'
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // "Upload video" asks where the video comes from: this device, or a Drive link
  const [chooserOpen, setChooserOpen] = useState(false)
  // Credits (null while loading, and when credits are off: no prices are shown then)
  const { credits, refresh: refreshCredits, apply: applyCredits } = useCredits()

  async function fetchVideos() {
    const res = await fetch('/api/videos')
    if (res.redirected || res.status === 401) { router.push('/login'); return }
    if (res.ok) {
      const { videos, folders } = await res.json()
      setVideos(videos ?? [])
      setFolders(folders ?? [])
    }
  }

  async function fetchPlan() {
    const res = await fetch('/api/billing/plan').catch(() => null)
    if (res?.ok) setPlanInfo(await res.json())
  }

  useEffect(() => {
    Promise.all([fetchVideos(), fetchPlan()]).finally(() => setLoading(false))
  }, [])

  // A video's reading is paid for once the worker has found its length — at the next look at /api/credits
  // (credits.ts sweep). So while one is processing, the balance is looked at with the list, and once more,
  // with the plan's hours, when one finishes or fails (user, 2026-11-18: it showed only after a reload)
  const processingIds = videos.filter(v => v.status === 'uploaded' || v.status === 'transcribing').map(v => v.id)
  usePolling(() => Promise.all([fetchVideos(), refreshCredits()]), processingIds.length > 0 || folders.some(f => f.state === 'working'))
  const processingKey = processingIds.join(',')
  const prevProcessing = useRef<string[]>([])
  useEffect(() => {
    const now = processingKey ? processingKey.split(',') : []
    if (prevProcessing.current.some(id => !now.includes(id))) { refreshCredits(); fetchPlan() }
    prevProcessing.current = now
  }, [processingKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // A Drive / Dropbox import running, or waiting for the OK on its credits: shown on the upload strip as a
  // file upload is (user, 2026-11-19), the newest one; a file upload in progress comes first
  // (one waiting for an answer before one still coming in)
  const linkJob = upload.state.phase === 'idle' && !upload.priceAsk
    ? videos.find(v => v.source_type === 'link' && v.status === 'awaiting_ok')
      ?? videos.find(v => v.source_type === 'link' && (v.status === 'uploaded' || v.status === 'transcribing')) ?? null
    : null
  // "/" anywhere on the page puts the cursor in the search box (user, 2026-11-11: as YouTube, GitHub, Gmail) —
  // not while typing somewhere (a rename, a link), with a key held (Ctrl, Alt, ⌘), or with a window open
  const searchRef = useRef<HTMLInputElement>(null)
  const searchBlocked = useRef(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || searchBlocked.current) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      const box = searchRef.current
      if (!box) return
      e.preventDefault()
      box.focus()
      box.select()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // The storage full: nothing more fits until a video is deleted (or, from step 3, expires)
  const storageFree = planInfo ? Math.max(0, planInfo.storageBytes - (planInfo.usage.storageBytes ?? 0)) : 0
  const atLimit = !!planInfo && planInfo.storageBytes > 0 && storageFree <= 0
  const topPlan = isTopPlan(planInfo?.plan)
  const moreSpace = topPlan ? 'Delete a video to make room.' : 'Delete a video to make room, or upgrade for more space.'
  // No plan (no free plan since 2026-11-16): uploading starts with the Trial pack or a plan
  const noPlan = planInfo?.plan === 'free'

  // Numbering follows upload order (newest = highest), independent of the current sort
  const indexById = useMemo(() => new Map(videos.map((v, i) => [v.id, videos.length - i])), [videos])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = videos
      .filter(v => !v.folder_only)
      .map(v => ({ video: v, title: displayTitle(v, indexById.get(v.id) ?? 0) }))
      .filter(x => !q || x.title.toLowerCase().includes(q))
    if (sort === 'oldest') list.reverse()
    if (sort === 'name') list.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))
    return list
  }, [videos, indexById, query, sort])
  // The grid: those videos and the folders, in one order. A search finds a folder by its name or by a clip inside it
  const cards = useMemo(() => {
    const q = query.trim().toLowerCase(), by = new Map(videos.map(v => [v.id, v]))
    const shown = folders.map(folder => ({ folder, clips: folder.video_ids.flatMap(id => by.get(id) ?? []) }))
      .filter(f => f.clips.length && (!q || [f.folder.name, ...f.clips.map(c => c.title ?? '')].some(t => t.toLowerCase().includes(q))))
    const all = [...visible.map(v => ({ ...v, at: +new Date(v.video.created_at), folder: null, clips: [] as DashVideo[] })),
      ...shown.map(f => ({ ...f, video: null, title: f.folder.name, at: +new Date(f.folder.created_at) }))]
    if (!shown.length) return all
    return all.sort(sort === 'name' ? (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }) : sort === 'oldest' ? (a, b) => a.at - b.at : (a, b) => b.at - a.at)
  }, [visible, folders, videos, query, sort])
  // (once per pick: the list is checked again every few seconds, which mustn't scroll or restart the glow)
  const spotDone = useRef<string | null>(null)
  useEffect(() => {
    if (!spotId) { spotDone.current = null; return }
    if (loading || spotDone.current === spotId) return
    if (!videos.some(v => v.id === spotId)) { setSpotId(null); return }
    if (videos.some(v => v.id === spotId && v.folder_only)) {
      const folder = folderWith(folders, spotId)
      spotDone.current = spotId
      if (folder) router.push(folderHref(folder.id, spotId))
      return
    }
    if (!visible.some(x => x.video.id === spotId)) { setQuery(''); return }
    spotDone.current = spotId
    const id = spotId
    window.setTimeout(() => document.getElementById(`vcard-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60)
    window.setTimeout(() => setSpotId(cur => (cur === id ? null : cur)), 2600)
  }, [spotId, loading, videos, visible, folders, router])

  function validateFile(f: File): string | null {
    // The plan's limit, once it's loaded (the server checks it again either way)
    if (planInfo && f.size > planInfo.maxFileSizeBytes) return `This file is larger than your plan's ${planInfo.maxFileSizeGb} GB limit for one video.`
    if (planInfo && planInfo.storageBytes > 0 && f.size > storageFree) return `This file is ${formatStorage(f.size)}, and ${formatStorage(storageFree)} of your ${planInfo.storageGb} GB is free. ${moreSpace}`
    // Any video (user, 2026-12-02): a known format, or a file the browser calls a video (the server checks it again)
    const ext = '.' + f.name.split('.').pop()?.toLowerCase()
    const notVideo = notAVideoMessage(f.name)
    if (notVideo) return notVideo
    if (!UPLOAD_VIDEO_EXTENSIONS.includes(ext) && !f.type.startsWith('video/')) return `This doesn’t look like a video file. You can upload ${UPLOAD_FORMATS_TEXT}.`
    return null
  }

  // No plan yet (a new account): uploading needs one, so Upload — and a video dropped on the page — goes straight to
  // the Plans page, the Trial shown first (user, 2026-12-02: no file picker, then "can't upload"). The server still checks.
  const toPlans = () => router.push('/pricing?start=trial')
  function startUpload(f: File) {
    if (uploading) return
    if (noPlan) { toPlans(); return }
    if (atLimit) { setUploadError(`Your ${planInfo?.storageGb} GB of storage is full. ${moreSpace}`); return }
    const error = validateFile(f)
    if (error) { setUploadError(error); return }
    setUploadError(null)
    upload.start(f)
  }

  // Page-wide drag-and-drop; the depth counter stops child elements from flickering the overlay
  function isFileDrag(e: React.DragEvent) { return Array.from(e.dataTransfer.types).includes('Files') }
  function onDragEnter(e: React.DragEvent) {
    if (!isFileDrag(e)) return
    e.preventDefault()
    dragDepth.current++
    setDragOver(true)
  }
  function onDragLeave(e: React.DragEvent) {
    if (!isFileDrag(e)) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragOver(false)
  }
  function onDrop(e: React.DragEvent) {
    e.preventDefault()
    dragDepth.current = 0
    setDragOver(false)
    const dropped = e.dataTransfer.files[0]
    if (dropped) startUpload(dropped)
  }

  function toggleSelected(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  function stopSelecting() {
    setSelecting(false)
    setSelected(new Set())
  }
  // A video that disappears (deleted elsewhere) can't stay selected
  useEffect(() => {
    setSelected(prev => {
      const live = new Set(videos.map(v => v.id))
      const next = new Set([...prev].filter(id => live.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [videos])
  // Esc leaves select mode (unless the delete dialog is open — it handles Esc itself)
  useEffect(() => {
    if (!selecting || pendingDelete) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') stopSelecting() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selecting, pendingDelete])

  async function renameVideo(id: string, title: string) {
    const prev = videos
    setVideos(vs => vs.map(v => v.id === id ? { ...v, title } : v))
    const res = await fetch(`/api/videos/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    }).catch(() => null)
    if (!res?.ok) setVideos(prev)
  }

  // Same full-screen loader as the clip board and editor (ring, glow, progress bar)
  // (user, 2026-11-11) the dashboard's frame and grey cards where the videos will be, not the full-screen loader
  if (loading) return <DashSkeleton />

  searchBlocked.current = chooserOpen || !!choosing || !!pendingDelete
  const usedBytes = planInfo?.usage.storageBytes ?? 0
  const usagePct = planInfo && planInfo.storageBytes > 0 ? Math.min(100, (usedBytes / planInfo.storageBytes) * 100) : 0
  const isEmpty = videos.length === 0

  return (
    <div
      className="dash"
      onDragEnter={onDragEnter}
      onDragOver={e => { if (isFileDrag(e)) e.preventDefault() }}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <nav className="dash-nav app-nav">
        <Breadcrumbs shine items={[{ label: 'Dashboard' }]} />
        <div className="dash-nav-right">
          {planInfo && !noPlan && (
            <div
              className={`dash-usage${usagePct >= 100 ? ' is-full' : usagePct >= 90 ? ' is-warn' : ''}`}
              role="img" aria-label={`${formatStorage(usedBytes)} of ${planInfo.storageGb} GB storage used`}
            >
              <span className="dash-usage-label"><strong>{formatStorage(usedBytes)}</strong> / {planInfo.storageGb} GB</span>
              <div className="dash-usage-bar"><div style={{ width: `${usagePct}%` }} /></div>
            </div>
          )}
          <CreditsBadge credits={credits} className="dash-credits" />
          {/* No plan: the Trial pack is the way in (no free plan since 2026-11-16); on the Trial, upgrade */}
          {(planInfo?.plan === 'free' || planInfo?.plan === 'trial') && (
            <a href="/pricing" className="dash-btn-fill fill-btn fill-btn-sm"><FillButtonContent>{planInfo.plan === 'free' ? 'Start trial' : 'Upgrade'}</FillButtonContent></a>
          )}
          {/* (the account's brand kits: set once, on every clip) */}
          <button type="button" onClick={() => openBrandKits()} className="dash-brand-link" aria-label="Brand kits: your logo, colours and caption look, on every clip">
            <BrandTagIcon />
            <span>Brand kits</span>
          </button>
          {/* RawEdit: a podcast's cameras in, the episode, trailers and clips out. Its pages are B2B's, in their own tab */}
          <a href={RAWEDIT_URL} target="_blank" rel="noopener noreferrer" className="dash-brand-link" aria-label="RawEdit: turn a podcast's camera footage into the episode, trailers and clips (opens in a new tab)">
            <Clapperboard size={16} aria-hidden="true" />
            <span>RawEdit</span>
          </a>
          <AccountMenu planInfo={planInfo} />
        </div>
      </nav>

      <main className={`dash-main${selecting ? ' has-selectbar' : ''}`}>
        {!isEmpty && (
          <div className="dash-head">
            {/* (user, 2026-11-11: the count was said twice — the top bar's "1 / 30 videos" says it) */}
            <h1><span className="dash-title">Your videos</span></h1>
            <div className="dash-tools">
              {/* Ready templates: another way to make a video, with the page's tools (owner, 2026-12-31). Phones, and the page with no videos yet, have it in the upload box */}
              {readyTemplates && (
                <a className="dash-rt-top" href="/ready-templates">
                  <LayoutTemplate size={17} aria-hidden="true" />
                  <span>Ready templates<small>Your video in a ready style</small></span>
                </a>
              )}
              <label className="dash-search">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
                  <path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                <input
                  ref={searchRef}
                  className="dash-input"
                  type="search"
                  placeholder="Search videos"
                  aria-label="Search videos"
                  aria-keyshortcuts="/"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  // Esc: clears the search, then leaves the box
                  onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); if (query) setQuery(''); else e.currentTarget.blur() } }}
                />
                {/* (the shortcut, shown in the empty box until it's clicked into) */}
                {!query && <kbd className="dash-search-kbd" aria-hidden="true">/</kbd>}
              </label>
              <SortMenu value={sort} onChange={setSort} />
              <button
                type="button"
                className={`dash-sort-btn dash-select-toggle${selecting ? ' is-on' : ''}`}
                aria-pressed={selecting}
                onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
              >
                {selecting ? 'Done' : 'Select'}
              </button>
            </div>
          </div>
        )}

        {/* The account's most urgent thing — storage running low (from 85%), a failed renewal, credits low, the
            Trial ending…: one banner, the site's (components/notices; it replaced the storage strip, 2026-11-26) */}
        <AccountBanner className="mb-4" />

        {/* Upload strip — takes the whole stage on first run */}
        <div className={`dash-drop${isEmpty ? ' is-empty' : ''}${dragOver ? ' is-over' : ''}`}>
          <input
            ref={fileInputRef}
            type="file"
            accept={UPLOAD_VIDEO_ACCEPT}
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) startUpload(f)
            }}
          />
          <div className="dash-drop-icon">
            <svg width={isEmpty ? 26 : 20} height={isEmpty ? 26 : 20} viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 16V4m0 0L7 9m5-5l5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </div>
          {linkJob ? (
            <LinkImportStrip
              key={linkJob.id}
              video={linkJob}
              onChanged={() => { fetchVideos(); fetchPlan(); refreshCredits() }}
            />
          ) : (<>
          <div className="dash-drop-text">
            {upload.state.phase === 'failed' ? (
              <>
                <p className="dash-upload-title" title={upload.state.fileName}>{upload.state.canRetry ? 'Upload paused' : 'Upload stopped'} · {upload.state.fileName}{upload.state.canRetry ? ` · ${upload.state.progress}%` : ''}</p>
                <FieldMessage className="dash-drop-error">{upload.state.error}</FieldMessage>
                <div className="dash-progress"><div style={{ width: `${upload.state.progress}%` }} /></div>
              </>
            ) : upload.priceAsk ? (
              <>
                <p className="dash-upload-title" title={upload.state.fileName}>Upload {upload.state.fileName}?</p>
                <p className="dash-upload-pace">
                  Reading this {upload.priceAsk.minutes} min video costs <b>{upload.priceAsk.credits} credits</b>. You have {upload.priceAsk.balance}.
                </p>
              </>
            ) : uploading ? (
              <>
                <p className="dash-upload-title" title={upload.state.fileName}>
                  {upload.state.phase === 'finishing' ? `Finishing ${upload.state.fileName}…` : `Uploading ${upload.state.fileName}`}
                </p>
                {/* How much is up, the measured speed and the time left (once it has been measured) */}
                {upload.state.phase === 'uploading' && upload.state.total > 0 && (
                  <p className="dash-upload-pace">
                    {formatBytes(upload.state.loaded)} of {formatBytes(upload.state.total)}
                    {upload.state.offline ? ' · waiting for your connection…' : uploadPace(upload.state) ? ` · ${uploadPace(upload.state)}` : ' · measuring speed…'}
                  </p>
                )}
                {/* the bar with its percentage beside it, then what to keep in mind */}
                <div className="dash-progress-row">
                  <div className="dash-progress"><div style={{ width: `${upload.state.progress}%` }} /></div>
                  <span className="dash-progress-pct">{upload.state.progress}%</span>
                </div>
                <p className="dash-upload-hint">{upload.state.offline
                  ? 'You’re offline. The upload carries on by itself as soon as you’re back online.'
                  : 'Keep this tab open. If the connection drops, the upload continues where it stopped.'}</p>
              </>
            ) : atLimit ? (
              <>
                <p>Your {planInfo?.storageGb} GB of storage on {planInfo?.planName} is full</p>
                <p>Delete a video to free up space{topPlan ? '.' : <>, or <a href="/pricing">upgrade your plan</a>.</>}</p>
              </>
            ) : (
              <>
                <p className={isEmpty ? undefined : 'dash-drop-dnd'}>{isEmpty ? 'Upload your first video' : 'Drag and drop a video anywhere on this page'}</p>
                <p>{UPLOAD_FORMATS_TEXT}{planInfo ? ` · up to ${planInfo.maxFileSizeGb} GB` : ''}{isEmpty ? ' · we’ll transcribe it so you can cut clips' : ''}</p>
              </>
            )}
          </div>
          {upload.state.phase === 'failed' ? (
            <div className="dash-drop-actions">
              <button type="button" className="dash-link-btn" onClick={upload.cancel}>{upload.state.canRetry ? 'Cancel' : 'OK'}</button>
              {upload.state.canRetry && (
                <button type="button" className="dash-upload-btn dash-upload-btn--plain" onClick={upload.retry}>Retry</button>
              )}
            </div>
          ) : upload.priceAsk ? (
            <div className="dash-drop-actions">
              <button type="button" className="dash-link-btn" onClick={upload.cancel}>Cancel</button>
              <button type="button" className="dash-upload-btn dash-upload-btn--plain" onClick={upload.confirmPrice}>Upload · {upload.priceAsk.credits} credits</button>
            </div>
          ) : upload.state.phase === 'uploading' ? (
            <button type="button" className="dash-link-btn" onClick={upload.cancel}>Cancel</button>
          ) : null}
          </>)}
          {proEdit && upload.state.phase === 'idle' && !linkJob && (
            <a className="dash-upload-btn dash-upload-btn--plain" href="/pro-edit">✦ Pro edit</a>
          )}
          {readyTemplates && upload.state.phase === 'idle' && !linkJob && (
            <a className={`dash-upload-btn dash-upload-btn--plain dash-rt-drop${isEmpty ? ' is-only' : ''}`} href="/ready-templates">Ready templates</a>
          )}
          {!atLimit && upload.state.phase === 'idle' && !linkJob && (
            <button className="dash-upload-btn" disabled={uploading} aria-haspopup="dialog" onClick={() => { setUploadError(null); if (noPlan) { toPlans(); return } setChooserOpen(true) }}>
              {/* Arrow flies out to the top-right on hover while a copy slides in from the bottom-left */}
              <span className="dash-upload-icon" aria-hidden>
                {uploading ? <Spinner /> : (
                  <>
                    <svg viewBox="0 0 14 15" width="10" fill="none" className="dash-upload-arrow"><path d="M13.376 11.552l-.264-10.44-10.44-.24.024 2.28 6.96-.048L.2 12.56l1.488 1.488 9.432-9.432-.048 6.912 2.304.024z" fill="currentColor" /></svg>
                    <svg viewBox="0 0 14 15" width="10" fill="none" className="dash-upload-arrow dash-upload-arrow--copy"><path d="M13.376 11.552l-.264-10.44-10.44-.24.024 2.28 6.96-.048L.2 12.56l1.488 1.488 9.432-9.432-.048 6.912 2.304.024z" fill="currentColor" /></svg>
                  </>
                )}
              </span>
              {uploading ? 'Uploading' : 'Upload video'}
            </button>
          )}
        </div>

        {uploadError && <AlertCard className="dash-error-card" symbol="upload" title="Can’t upload this video" detail={uploadError} onClose={() => setUploadError(null)} />}

        {!isEmpty && (cards.length > 0 ? (
          <div className="dash-grid">
            {cards.map(({ video, title, folder, clips }) => folder ? (
              <FolderCard key={`folder-${folder.id}`} folder={folder} clips={clips} plan={planInfo?.plan ?? null} selecting={selecting} />
            ) : video && (
              <VideoCard
                key={video.id}
                video={video}
                inStrip={linkJob?.id === video.id}
                spot={spotId === video.id}
                title={title}
                selecting={selecting}
                selected={selected.has(video.id)}
                onToggle={() => toggleSelected(video.id)}
                onRename={t => renameVideo(video.id, t)}
                onDelete={() => setPendingDelete([{ video, title }])}
                onRetry={async () => {
                  const problem = await retryVideo(video.id)
                  if (problem) return problem
                  await fetchVideos()
                  refreshCredits()
                  return null
                }}
                plan={planInfo?.plan ?? null}
                onKeep={async keep => {
                  const problem = await keepVideo(video.id, keep)
                  if (problem) return problem
                  await fetchVideos()
                  return null
                }}
                onOpen={() => setChoosing({ id: video.id, title, videoUrl: video.video_url, posterUrl: video.poster_url, durationMs: video.duration_ms })}
                onGo={mode => router.push(`/videos/${video.id}?start=${mode}`)}
              />
            ))}
          </div>
        ) : (
          <p className="dash-note">No videos match &ldquo;{query}&rdquo;</p>
        ))}
      </main>

      {dragOver && <div className="dash-drop-overlay">Drop your video to upload</div>}

      {/* Select mode: what's ticked, and what to do with it */}
      {selecting && (() => {
        const allIds = visible.map(x => x.video.id)
        const allOn = allIds.length > 0 && allIds.every(id => selected.has(id))
        return (
          <div className="dash-selectbar" role="toolbar" aria-label="Selected videos">
            <span className="dash-selectbar-count" aria-live="polite">
              {selected.size === 0 ? 'Tap videos to select them' : `${selected.size} selected`}
            </span>
            <button type="button" className="dash-link-btn"
              onClick={() => setSelected(allOn ? new Set() : new Set(allIds))} disabled={allIds.length === 0}>
              {allOn ? 'Clear' : `Select all (${allIds.length})`}
            </button>
            <button type="button" className="dash-link-btn" onClick={stopSelecting}>Cancel</button>
            <button type="button" className="dash-btn dash-btn-danger" disabled={selected.size === 0}
              onClick={() => setPendingDelete(visible.filter(x => selected.has(x.video.id)).map(x => ({ video: x.video, title: x.title })))}>
              Delete{selected.size > 0 ? ` ${selected.size}` : ''}
            </button>
          </div>
        )
      })()}

      {chooserOpen && (
        <UploadChooser
          maxFileSizeGb={planInfo?.maxFileSizeGb}
          onClose={() => setChooserOpen(false)}
          onDevice={() => { setChooserOpen(false); fileInputRef.current?.click() }}
          onFile={f => { setChooserOpen(false); startUpload(f) }}
          onImported={() => { setChooserOpen(false); fetchVideos(); fetchPlan(); refreshCredits() }}
        />
      )}

      {choosing && (
        <EditModeDialog videoId={choosing.id} title={choosing.title} videoUrl={choosing.videoUrl} posterUrl={choosing.posterUrl} durationMs={choosing.durationMs} credits={credits} onClose={() => { setChoosing(null); refreshCredits() }}
          onPick={mode => router.push(`/videos/${choosing.id}?start=${mode}`)} />
      )}

      {pendingDelete && pendingDelete.length > 0 && (
        <DeleteDialog
          items={pendingDelete.map(p => ({ id: p.video.id, title: p.title, clipCount: p.video.clip_count ?? 0 }))}
          folders={folders}
          onClose={() => setPendingDelete(null)}
          onDeleted={ids => {
            const gone = new Set(ids)
            setVideos(prev => prev.filter(x => !gone.has(x.id)))
            setPendingDelete(null)
            if (selecting) stopSelecting()
            fetchPlan()
            if (folders.length) fetchVideos()
          }}
        />
      )}
    </div>
  )
}

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'name', label: 'Name' },
]

// Brand-styled replacement for the native <select> (whose open list can't be styled).
// Keyboard: ↑/↓ move, Enter/Space pick, Esc closes.
function SortMenu({ value, onChange }: { value: SortKey; onChange: (v: SortKey) => void }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const ref = useDismiss(open, () => setOpen(false))
  const buttonRef = useRef<HTMLButtonElement>(null)
  const current = SORT_OPTIONS.find(o => o.value === value) ?? SORT_OPTIONS[0]

  function openMenu() {
    setActive(SORT_OPTIONS.findIndex(o => o.value === value))
    setOpen(true)
  }
  function pick(v: SortKey) {
    onChange(v)
    setOpen(false)
    buttonRef.current?.focus()
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMenu() }
      return
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % SORT_OPTIONS.length) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i - 1 + SORT_OPTIONS.length) % SORT_OPTIONS.length) }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(SORT_OPTIONS[active].value) }
    if (e.key === 'Tab') setOpen(false)
  }

  return (
    <div ref={ref} className="dash-sort" onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        className="dash-sort-btn"
        aria-label={`Sort videos: ${current.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openMenu())}
      >
        {current.label}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ul className="dash-popover dash-sort-list" role="listbox" aria-label="Sort videos" aria-activedescendant={`sort-${SORT_OPTIONS[active].value}`}>
          {SORT_OPTIONS.map((o, i) => (
            <li
              key={o.value}
              id={`sort-${o.value}`}
              role="option"
              aria-selected={o.value === value}
              className={`dash-menu-item${i === active ? ' is-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o.value)}
            >
              {o.label}
              {o.value === value && (
                <svg className="dash-sort-check" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * A link import's speed and time left, from the bytes the worker reports with each check (the getting step and
 * the saving step each count their own bytes: a count that goes down starts the measuring again)
 */
function useLinkPace(bytes: number | null | undefined, total: number | null | undefined, step: 'get' | 'save' | 'other') {
  const last = useRef<{ t: number; b: number; step: string } | null>(null)
  const [speed, setSpeed] = useState<number | null>(null)
  useEffect(() => {
    if (bytes == null || !total || step === 'other') { last.current = null; setSpeed(null); return }
    const now = Date.now(), prev = last.current
    last.current = { t: now, b: bytes, step }
    if (!prev || prev.step !== step || bytes < prev.b) { setSpeed(null); return }
    if (bytes === prev.b || now - prev.t < 500) return
    const sample = (bytes - prev.b) / ((now - prev.t) / 1000)
    setSpeed(s => (s == null ? sample : s * 0.6 + sample * 0.4))
  }, [bytes, total, step])
  const left = speed && total && bytes != null ? Math.max(0, (total - bytes) / speed) : null
  return speed && left != null ? uploadPace({ bytesPerSec: speed, secondsLeft: Math.round(left) } as Parameters<typeof uploadPace>[0]) : null
}

/**
 * A Drive / Dropbox import on the upload strip, the way a file upload shows (user, 2026-11-19): its name, the
 * step, how much is in with the speed and time left, the bar counting up a percent at a time, Cancel. Once
 * the file is in (status 'awaiting_ok'), the reading's credits are asked before anything reads it, as a file
 * upload asks before it starts: Continue charges it, Cancel deletes it (nothing charged).
 */
function LinkImportStrip({ video, onChanged }: { video: DashVideo; onChanged: () => void }) {
  const from = video.link_from ?? 'your link'
  const name = video.title?.trim() || null
  const waiting = video.status === 'awaiting_ok'
  const real = waiting ? 100 : video.status === 'uploaded' ? 0 : (video.download_progress ?? 0)
  const pct = useSmoothPct(real)
  const whole = Math.floor(pct)
  // The worker's steps (its lib/linkProgress.ts): getting 5–50, checking 51, saving 52–95, almost 96 — by the real value
  const step: 'get' | 'save' | 'other' = video.status !== 'transcribing' ? 'other' : real <= 50 ? 'get' : real >= 52 && real < 96 ? 'save' : 'other'
  const pace = useLinkPace(video.download_bytes, video.download_total, step)
  const [busy, setBusy] = useState<'continue' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [price, setPrice] = useState<{ on: boolean; credits?: number; balance?: number; overMs?: number; msLeft?: number; limitedBy?: 'plan' | 'day'; uploadsLeft?: number | null } | null>(null)

  // Waiting for the OK: what reading it costs (asked once it is waiting)
  useEffect(() => {
    if (!waiting) return
    let gone = false
    fetch(`/api/videos/${video.id}/import`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null).then(p => { if (!gone) setPrice(p ?? { on: false }) })
      .catch(() => { if (!gone) setPrice({ on: false }) })
    return () => { gone = true }
  }, [waiting, video.id])

  async function cancel() {
    setBusy('cancel'); setError(null)
    const r = await fetch('/api/videos', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [video.id] }) }).catch(() => null)
    if (!r?.ok) { setError('Could not cancel it. Try again.'); setBusy(null); return }
    onChanged()
  }
  async function go() {
    setBusy('continue'); setError(null)
    const r = await fetch(`/api/videos/${video.id}/import`, { method: 'POST' }).catch(() => null)
    if (!r?.ok) {
      const d = r ? await r.json().catch(() => ({})) : {}
      setError(d.error ?? 'Could not continue. Try again.'); setBusy(null); return
    }
    watchActivity()
    onChanged()
  }

  const credits = price?.credits ?? 0
  const minutes = Math.max(1, Math.ceil((video.duration_ms ?? 0) / 60_000))
  // (the Trial's uploads used up, past the plan's hours (back 2026-11-22) or today's safety limit, or short of credits: said
  // here, Continue would only be refused.
  // uploadsLeft is null on a paid plan: no uploads limit since 2026-11-21)
  const blocked = waiting && price?.on
    ? (price.uploadsLeft ?? 1) <= 0 ? 'You have no uploads left on your Trial. Choose a plan to upload more.'
      : (price.overMs ?? 0) > 0 && price.limitedBy === 'plan'
        ? `This ${minutes} min video is longer than the ${Math.floor((price.msLeft ?? 0) / 60_000)} min of video left on your plan. Upgrade for more hours.`
      : (price.overMs ?? 0) > 0 ? `This ${minutes} min video goes past today's limit for one day. It comes back at midnight.`
        : credits > (price.balance ?? 0) ? `Reading it needs ${credits} credits and you have ${price.balance ?? 0}. Top up to continue.`
          : null
    : null
  const stepWords = video.status === 'uploaded' ? 'Waiting to start…'
    : step === 'get' ? `Getting it from ${from}`
      : real < 52 ? 'Checking the video…'
        : step === 'save' ? 'Saving your video' : 'Almost ready…'

  if (waiting) {
    return (
      <>
        <div className="dash-drop-text">
          <p className="dash-upload-title" title={name ?? undefined}>Import {name ?? 'this video'}?</p>
          {!price ? (
            <p className="dash-upload-pace">Working out the credits…</p>
          ) : !price.on ? (
            <p className="dash-upload-pace">It&apos;s in. Continue to start reading it.</p>
          ) : (
            <p className="dash-upload-pace">
              {credits > 0
                ? <>Reading this {minutes} min video costs <b>{credits} credits</b>. You have {price.balance ?? 0}.</>
                : <>Reading this {minutes} min video uses no credits.</>}
            </p>
          )}
          {(error || blocked) && <FieldMessage className="dash-drop-error">{error ?? blocked}</FieldMessage>}
          <p className="dash-upload-hint">Nothing is charged until you continue. Cancel removes it.</p>
        </div>
        <div className="dash-drop-actions">
          <button type="button" className="dash-link-btn" disabled={!!busy} onClick={cancel}>{busy === 'cancel' ? 'Cancelling…' : 'Cancel'}</button>
          {!blocked && (
            <button type="button" className="dash-upload-btn dash-upload-btn--plain" disabled={!!busy || !price} onClick={go}>
              {busy === 'continue' ? 'Starting…' : price?.on && credits > 0 ? `Continue · ${credits} credits` : 'Continue'}
            </button>
          )}
        </div>
      </>
    )
  }

  return (
    <>
      <div className="dash-drop-text">
        <p className="dash-upload-title" title={name ?? undefined}>Importing {name ?? 'your video'} from {from}</p>
        <p className="dash-upload-pace">
          {stepWords}
          {(step === 'get' || step === 'save') && video.download_total
            ? ` · ${formatBytes(video.download_bytes ?? 0)} of ${formatBytes(video.download_total)}${pace ? ` · ${pace}` : ''}`
            : ''}
        </p>
        <div className="dash-progress-row">
          <div className="dash-progress"><div style={{ width: `${Math.max(2, pct)}%` }} /></div>
          <span className="dash-progress-pct">{whole}%</span>
        </div>
        {error && <FieldMessage className="dash-drop-error">{error}</FieldMessage>}
        <p className="dash-upload-hint">You can leave this page: the import carries on, and the video shows below when it&apos;s in.</p>
      </div>
      <button type="button" className="dash-link-btn" disabled={!!busy} onClick={cancel}>{busy === 'cancel' ? 'Cancelling…' : 'Cancel'}</button>
    </>
  )
}

// Which service a pasted link points at — lights up that logo in the upload sheet
function linkProvider(url: string): 'drive' | null {
  const u = url.trim().toLowerCase()
  if (/(^|\/\/|\.)(drive|docs)\.google\.com\//.test(u)) return 'drive'
  return null
}

function DriveLogo() {
  return (
    <svg width="18" height="16" viewBox="0 0 87.3 78" aria-hidden="true">
      <path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3L27.5 53H0c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
      <path d="M43.65 25L29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44A9.06 9.06 0 000 53h27.5z" fill="#00ac47" />
      <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5z" fill="#ea4335" />
      <path d="M43.65 25L57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
      <path d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
      <path d="M73.4 26.5l-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
    </svg>
  )
}

// "Upload video": drop or browse a file from this device, or import from a Google Drive link
function UploadChooser({ maxFileSizeGb, onClose, onDevice, onFile, onImported }: {
  maxFileSizeGb?: number
  onClose: () => void
  onDevice: () => void
  onFile: (f: File) => void
  onImported: () => void
}) {
  const [link, setLink] = useState('')
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const provider = linkProvider(link)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !importing) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [importing, onClose])

  async function importLink(e: React.FormEvent) {
    e.preventDefault()
    const url = link.trim()
    if (!url || importing) return
    setImporting(true)
    setError(null)
    try {
      const res = await fetch('/api/ingest/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...uploadIdHeaders(newUploadId()) },
        body: JSON.stringify({ url }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not import that link')
      watchActivity()
      onImported() // the new video appears on the dashboard with its download progress
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import that link')
      setImporting(false)
    }
  }

  // Drops inside the sheet are handled here, not by the page-wide drop zone behind it
  const stop = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation() }

  return (
    <div
      className="dash-modal-backdrop dash-sheet-backdrop"
      onClick={() => { if (!importing) onClose() }}
      onDragEnter={stop}
      onDragOver={stop}
      onDragLeave={stop}
      onDrop={stop}
    >
      <div className="dash-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={e => e.stopPropagation()}>
        <div className="dash-sheet-head">
          <div>
            <h2 id="sheet-title">Add a video</h2>
            <p>{UPLOAD_FORMATS_TEXT}{maxFileSizeGb ? ` · up to ${maxFileSizeGb} GB` : ''}</p>
          </div>
          <button type="button" className="dash-sheet-close" aria-label="Close" onClick={onClose} disabled={importing}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          className={`dash-sheet-drop${over ? ' is-over' : ''}`}
          onClick={onDevice}
          onDragEnter={e => { stop(e); setOver(true) }}
          onDragOver={stop}
          onDragLeave={e => { stop(e); if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
          onDrop={e => { stop(e); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f) }}
          autoFocus
        >
          <span className="dash-sheet-drop-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
              <path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M4 15v3a2 2 0 002 2h12a2 2 0 002-2v-3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <strong>{over ? 'Release to upload' : 'Drag and drop your video'}</strong>
          <span>or <em>browse files</em> from your computer</span>
        </button>

        <div className="dash-sheet-or" aria-hidden="true"><span>or import from a link</span></div>

        <form className="dash-sheet-link" onSubmit={importLink}>
          <div className={`dash-sheet-field${provider ? ' is-known' : ''}`}>
            <span className="dash-sheet-field-icon" aria-hidden="true">
              {provider === 'drive' ? <DriveLogo /> : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M10 14a4 4 0 005.66 0l3-3a4 4 0 00-5.66-5.66l-1 1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  <path d="M14 10a4 4 0 00-5.66 0l-3 3a4 4 0 005.66 5.66l1-1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              )}
            </span>
            <input
              type="url"
              inputMode="url"
              aria-label="Google Drive link"
              placeholder="Paste a Google Drive link"
              value={link}
              onChange={e => { setLink(e.target.value); setError(null) }}
              disabled={importing}
            />
            <button type="submit" className="dash-sheet-import" disabled={!link.trim() || importing}>
              {importing ? <><Spinner /> Importing</> : 'Import'}
            </button>
          </div>
          {error ? (
            <FieldMessage className="dash-sheet-error">{error}</FieldMessage>
          ) : (
            <div className="dash-sheet-sources">
              <span className={`dash-sheet-source${provider === 'drive' ? ' is-on' : ''}`}><DriveLogo /> Google Drive</span>
              <span className="dash-sheet-note">Share as &ldquo;Anyone with the link&rdquo;</span>
            </div>
          )}
        </form>

        <div className="dash-sheet-foot">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="2" />
            <path d="M8 11V7a4 4 0 018 0v4" stroke="currentColor" strokeWidth="2" />
          </svg>
          Your videos stay private to your account
        </div>
      </div>
    </div>
  )
}
