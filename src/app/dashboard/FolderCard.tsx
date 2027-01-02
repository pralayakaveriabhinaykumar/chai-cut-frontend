'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Spinner } from '@/components/ui/spinner'
import { expiresLabel, expiresSoon } from '@/lib/expiry'
import { folderHref, type ProFolder } from '@/lib/proFolders'
import type { DashVideo } from './videoCards'

/** A Pro edit on the dashboard: one card for all its clips, which are seen on its own page (styles: .fcard in dashboard.css) */
export function FolderCard({ folder, clips, plan, selecting }: {
  folder: ProFolder
  clips: DashVideo[]
  plan: string | null
  /** Select mode picks videos: a folder steps aside */
  selecting: boolean
}) {
  const made = new Date(folder.created_at)
  const date = made.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(made.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
  const soon = clips.filter(c => c.status === 'ready' && !c.kept && expiresSoon(c.expires_at, plan)).map(c => c.expires_at!).sort()[0]
  const pics = clips.slice(0, 4), count = `${clips.length} clip${clips.length === 1 ? '' : 's'}`
  return (
    <Link href={folderHref(folder.id)} id={`fcard-${folder.id}`} className={`vcard fcard is-ready${selecting ? ' is-aside' : ''}`} prefetch={false}
      aria-label={`Open the folder ${folder.name}, ${count}`} aria-disabled={selecting || undefined} tabIndex={selecting ? -1 : undefined}
      onClick={e => { if (selecting) e.preventDefault() }}>
      <span className="vcard-thumb fcard-pics" data-n={pics.length}>
        {pics.map(c => <Picture key={c.id} url={c.poster_url ?? null} />)}
        <span className="vcard-chip vcard-clips"><FolderIcon size={12} />{count}</span>
      </span>
      <span className="vcard-info">
        <span className="vcard-text">
          <span className="vcard-title">{folder.name}</span>
          <span className="vcard-meta">
            <span>{date}</span>
            <span className="vcard-meta-dot" aria-hidden="true">·</span>
            <FolderStateText state={folder.state} />
          </span>
          {soon && !selecting && <span className="vcard-expiry"><span className="vcard-expiry-tag">{expiresLabel(soon)}</span></span>}
        </span>
      </span>
    </Link>
  )
}

const SAYS: Record<ProFolder['state'], string> = { working: 'Making your video…', asking: 'Waiting for your answer', ready: 'Pro edit ready', failed: 'Pro edit failed', uploads: 'Not used in an edit yet' }
export function FolderStateText({ state }: { state: ProFolder['state'] }) {
  return <span className="fcard-state" data-state={state}>{state === 'working' && <Spinner />}{SAYS[state]}</span>
}

export function FolderIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  )
}

/** A clip's picture. Its first link is kept: each look at the list signs a new one, which would load it again */
function Picture({ url }: { url: string | null }) {
  const [src, setSrc] = useState(url), [failed, setFailed] = useState(false)
  useEffect(() => { if (!src && url) setSrc(url) }, [src, url])
  return (
    <span className="fcard-pic">
      {src && !failed
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt="" draggable={false} decoding="async" onError={() => setFailed(true)} />
        : <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3" stroke="currentColor" strokeWidth="1.5" /><path d="M10 9v6l5-3-5-3z" fill="currentColor" /></svg>}
    </span>
  )
}
