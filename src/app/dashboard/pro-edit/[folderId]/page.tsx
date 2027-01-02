'use client'

import '../../dashboard.css'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { AccountMenu } from '@/components/ui/account-menu'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { CreditsBadge } from '@/components/ui/credits-badge'
import { AlertCard } from '@/components/notices/Notices'
import { SPOT_VIDEO } from '@/lib/notices'
import { UPLOADS_FOLDER, folderWith, folderHref, type ProFolder } from '@/lib/proFolders'
import { useCredits } from '@/lib/useCredits'
import { usePolling } from '@/lib/usePolling'
import { DashSkeleton } from '../../DashSkeleton'
import { FolderStateText } from '../../FolderCard'
import { DeleteDialog, EditModeDialog, VideoCard, keepVideo, retryVideo, type DashVideo } from '../../videoCards'

/** One Pro edit's folder: its finished video, and the clips it was made from (or, at /uploads, clips no edit uses) */
export default function FolderPage() {
  const { folderId } = useParams<{ folderId: string }>(), router = useRouter()
  const uploads = folderId === UPLOADS_FOLDER
  const [videos, setVideos] = useState<DashVideo[]>([]), [folders, setFolders] = useState<ProFolder[]>([])
  const [loaded, setLoaded] = useState(false), [failed, setFailed] = useState(false)
  const [planInfo, setPlanInfo] = useState<React.ComponentProps<typeof AccountMenu>['planInfo']>(null)
  const { credits, refresh: refreshCredits } = useCredits()

  const load = useCallback(async () => {
    const res = await fetch('/api/videos').catch(() => null)
    if (res && (res.redirected || res.status === 401)) { router.push('/login'); return }
    if (!res?.ok) { setFailed(true); return }
    const d = await res.json()
    setVideos(d.videos ?? []); setFolders(d.folders ?? []); setFailed(false); setLoaded(true)
  }, [router])
  useEffect(() => { void load(); fetch('/api/billing/plan').then(r => r.ok ? r.json() : null).then(p => p && setPlanInfo(p)).catch(() => {}) }, [load])

  const folder = folders.find(f => f.id === folderId) ?? null
  const clips = useMemo(() => {
    const by = new Map(videos.map(v => [v.id, v]))
    return (folder?.video_ids ?? []).flatMap((id, i) => { const v = by.get(id); return v ? [{ video: v, title: v.title?.trim() || `Clip ${i + 1}` }] : [] })
  }, [videos, folder])
  usePolling(() => Promise.all([load(), refreshCredits()]), folder?.state === 'working' || clips.some(c => c.video.status === 'uploaded' || c.video.status === 'transcribing'))

  // The finished video: asked again when the edit's state changes (a change finished)
  const [video, setVideo] = useState<{ video_url: string | null; wide: boolean } | null>(null)
  const state = folder?.state
  useEffect(() => {
    if (uploads || !state) return
    let gone = false
    fetch(`/api/pro-edit/folders/${folderId}`).then(r => r.ok ? r.json() : null).then(v => { if (!gone && v) setVideo(v) }).catch(() => {})
    return () => { gone = true }
  }, [folderId, uploads, state])

  // A clip picked out ("See why" on an alert): scrolled to and glowing a moment; one in another folder opens that one
  const [spotId, setSpotId] = useState<string | null>(null)
  useEffect(() => {
    const first = new URLSearchParams(window.location.search).get('video')
    if (first) { setSpotId(first); window.history.replaceState(window.history.state, '', window.location.pathname) }
    const on = (e: Event) => setSpotId((e as CustomEvent<string>).detail ?? null)
    window.addEventListener(SPOT_VIDEO, on)
    return () => window.removeEventListener(SPOT_VIDEO, on)
  }, [])
  const spotDone = useRef<string | null>(null)
  useEffect(() => {
    if (!spotId) { spotDone.current = null; return }
    if (!loaded || spotDone.current === spotId) return
    spotDone.current = spotId
    if (!clips.some(c => c.video.id === spotId)) { const other = folderWith(folders, spotId); router.push(other ? folderHref(other.id, spotId) : `/dashboard?video=${encodeURIComponent(spotId)}`); return }
    window.setTimeout(() => document.getElementById(`vcard-${spotId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60)
    window.setTimeout(() => setSpotId(cur => cur === spotId ? null : cur), 2600)
  }, [spotId, loaded, clips, folders, router])

  const [selecting, setSelecting] = useState(false), [selected, setSelected] = useState<Set<string>>(new Set())
  const [pending, setPending] = useState<{ video: DashVideo; title: string }[] | null>(null)
  const [choosing, setChoosing] = useState<{ video: DashVideo; title: string } | null>(null)
  const stop = () => { setSelecting(false); setSelected(new Set()) }
  useEffect(() => {
    if (!selecting || pending) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') stop() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selecting, pending])

  // Its name, which is the chat's too
  const [draft, setDraft] = useState<string | null>(null), [nameError, setNameError] = useState<string | null>(null)
  const dropped = useRef(false)
  async function saveName() {
    const name = draft?.trim(); setDraft(null)
    if (dropped.current || !name || name === folder?.name) { dropped.current = false; return }
    const before = folders; setNameError(null)
    setFolders(fs => fs.map(f => f.id === folderId ? { ...f, name } : f))
    const res = await fetch(`/api/pro-edit/folders/${folderId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }).catch(() => null)
    if (!res?.ok) { setFolders(before); setNameError('Couldn’t save the name. Please try again.') }
  }

  if (!loaded && !failed) return <DashSkeleton />
  const allOn = clips.length > 0 && clips.every(c => selected.has(c.video.id)), chosen = clips.filter(c => selected.has(c.video.id))
  return (
    <div className="dash">
      <nav className="dash-nav app-nav">
        <Breadcrumbs shine items={[{ label: 'Dashboard', href: '/dashboard' }, { label: folder?.name ?? 'Folder' }]} />
        <div className="dash-nav-right">
          <CreditsBadge credits={credits} className="dash-credits" />
          <AccountMenu planInfo={planInfo} />
        </div>
      </nav>
      <main className={`dash-main${selecting ? ' has-selectbar' : ''}`}>
        <Link href="/dashboard" className="fpage-back">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 6l-6 6 6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          All videos
        </Link>
        {!loaded ? (
          <AlertCard title="Couldn’t open this folder" detail="Check your connection, then try again." onRetry={() => void load()} />
        ) : !folder ? (
          <p className="dash-note">This folder isn’t here any more. <Link href="/dashboard" className="fpage-link">Go to your videos</Link></p>
        ) : (<>
          <div className="dash-head">
            <h1 className="fpage-title">
              {draft !== null ? (
                <input className="vcard-rename fpage-rename" autoFocus maxLength={120} aria-label="Folder name" value={draft} onChange={e => setDraft(e.target.value)} onFocus={e => e.target.select()} onBlur={saveName}
                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); dropped.current = true; e.currentTarget.blur() } }} />
              ) : (<>
                <span className="dash-title">{folder.name}</span>
                {!uploads && (
                  <button type="button" className="fpage-edit" aria-label="Rename this folder" onClick={() => setDraft(folder.name)}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.12 2.12 0 0 0-3-3L5 17v3z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /><path d="M13.5 8.5l2 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
                  </button>
                )}
              </>)}
            </h1>
          </div>
          {nameError && <p className="dash-error" role="alert">{nameError}</p>}

          {!uploads && (
            <section className="fpage-final" aria-label="Finished video">
              {video?.video_url && <video className={video.wide ? 'is-wide' : undefined} src={video.video_url} controls playsInline preload="metadata" />}
              <div className="fpage-final-text">
                <h2>{video?.video_url || (!video && folder.state === 'ready') ? 'Your finished video' : folder.state === 'failed' ? 'This Pro edit didn’t finish' : 'No finished video yet'}</h2>
                <p><FolderStateText state={folder.state} /></p>
                <Link href={`/pro-edit/${folder.id}`} className="dash-upload-btn dash-upload-btn--plain fpage-open">Open Pro edit</Link>
              </div>
            </section>
          )}

          <div className="fpage-clips">
            <h2>{uploads ? 'Uploaded in Pro edit, not used yet' : 'Clips'} <span>{clips.length}</span></h2>
            <button type="button" className={`dash-sort-btn dash-select-toggle${selecting ? ' is-on' : ''}`} aria-pressed={selecting} onClick={() => selecting ? stop() : setSelecting(true)}>{selecting ? 'Done' : 'Select'}</button>
          </div>
          <div className="dash-grid">
            {clips.map(({ video: v, title }) => (
              <VideoCard key={v.id} video={v} title={title} spot={spotId === v.id} plan={planInfo?.plan ?? null}
                selecting={selecting} selected={selected.has(v.id)}
                onToggle={() => setSelected(s => { const n = new Set(s); if (!n.delete(v.id)) n.add(v.id); return n })}
                onRename={async name => {
                  const before = videos
                  setVideos(vs => vs.map(x => x.id === v.id ? { ...x, title: name } : x))
                  const res = await fetch(`/api/videos/${v.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: name }) }).catch(() => null)
                  if (!res?.ok) setVideos(before)
                }}
                onDelete={() => setPending([{ video: v, title }])}
                onRetry={async () => { const problem = await retryVideo(v.id); if (!problem) { await load(); refreshCredits() } return problem }}
                onKeep={async keep => { const problem = await keepVideo(v.id, keep); if (!problem) await load(); return problem }}
                onOpen={() => setChoosing({ video: v, title })}
                onGo={mode => router.push(`/videos/${v.id}?start=${mode}`)} />
            ))}
          </div>
        </>)}
      </main>

      {selecting && folder && (
        <div className="dash-selectbar" role="toolbar" aria-label="Selected clips">
          <span className="dash-selectbar-count" aria-live="polite">{chosen.length === 0 ? 'Tap clips to select them' : `${chosen.length} selected`}</span>
          <button type="button" className="dash-link-btn" onClick={() => setSelected(allOn ? new Set() : new Set(clips.map(c => c.video.id)))}>{allOn ? 'Clear' : `Select all (${clips.length})`}</button>
          <button type="button" className="dash-link-btn" onClick={stop}>Cancel</button>
          <button type="button" className="dash-btn dash-btn-danger" disabled={!chosen.length} onClick={() => setPending(chosen)}>Delete{chosen.length ? ` ${chosen.length}` : ''}</button>
        </div>
      )}
      {choosing && (
        <EditModeDialog videoId={choosing.video.id} title={choosing.title} videoUrl={choosing.video.video_url} posterUrl={choosing.video.poster_url} durationMs={choosing.video.duration_ms} credits={credits}
          onClose={() => { setChoosing(null); refreshCredits() }} onPick={mode => router.push(`/videos/${choosing.video.id}?start=${mode}`)} />
      )}
      {pending && pending.length > 0 && (
        <DeleteDialog items={pending.map(p => ({ id: p.video.id, title: p.title, clipCount: p.video.clip_count ?? 0 }))} folders={folders} onClose={() => setPending(null)}
          onDeleted={ids => {
            setPending(null); stop()
            // (the edit went with the clip it began with, or nothing is left: back to all videos)
            if (folder?.starts.some(id => ids.includes(id)) || ids.length >= clips.length) router.push('/dashboard')
            else void load()
          }} />
      )}
    </div>
  )
}
