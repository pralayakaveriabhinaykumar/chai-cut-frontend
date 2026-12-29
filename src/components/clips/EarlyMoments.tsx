'use client'

import { useEffect, useRef } from 'react'
import { clipSource } from '@/modules/clips/earlySource'
import { localUrlOf, markLocalFileLost, useLocalUpload } from '@/modules/upload/localFiles'

export interface EarlyMomentView { start_ms: number; end_ms: number; title: string | null; reason: string | null }

/**
 * Spec 015 stage 3 (T051): the moments a Make my clips run found while the video is still uploading
 * (it frames them once the file is in). In the uploading tab each plays from the user's own file, from
 * its in to its out; anywhere else it says the video is still uploading. Only rendered with
 * CLIPS_BEFORE_UPLOAD on (the server sends no moments otherwise).
 */
export function EarlyMoments({ storageKey, fileIn, serverUrl, moments }: {
  /** The video's storage path = this tab's upload key */
  storageKey: string | null
  fileIn: boolean
  serverUrl: string | null
  moments: EarlyMomentView[]
}) {
  const local = useLocalUpload(storageKey)
  const localUrl = local && !local.lost ? localUrlOf(storageKey) : null
  if (!moments.length) return null
  return (
    <section className="ag-banner" role="status" aria-live="polite" style={{ display: 'block' }}>
      <p className="font-semibold">
        {moments.length} moment{moments.length === 1 ? '' : 's'} found
        {local && !local.done ? ` · uploading ${Math.min(99, local.progress)} %` : ''}
      </p>
      <p className="ag-banner-sub">Your clips are framed as soon as the upload ends. You can watch the moments now.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, marginTop: 12 }}>
        {moments.map(m => (
          <MomentCard key={`${m.start_ms}-${m.end_ms}`} moment={m} storageKey={storageKey}
            source={clipSource({ startMs: m.start_ms, endMs: m.end_ms, localUrl, serverUrl, fileIn })} />
        ))}
      </div>
    </section>
  )
}

function MomentCard({ moment, source, storageKey }: { moment: EarlyMomentView; source: ReturnType<typeof clipSource>; storageKey: string | null }) {
  const ref = useRef<HTMLVideoElement>(null)
  // (the media fragment ends playback at the out in most browsers; this makes sure, and rewinds for the next play)
  useEffect(() => {
    const v = ref.current
    if (!v || source.kind === 'waiting') return
    const stopAtOut = () => { if (v.currentTime >= source.endS) { v.pause(); v.currentTime = source.startS } }
    const toIn = () => { if (source.kind === 'server') v.currentTime = source.startS }
    v.addEventListener('timeupdate', stopAtOut)
    v.addEventListener('loadedmetadata', toIn)
    return () => { v.removeEventListener('timeupdate', stopAtOut); v.removeEventListener('loadedmetadata', toIn) }
  }, [source])
  const len = Math.round((moment.end_ms - moment.start_ms) / 1000)
  return (
    <div>
      {source.kind === 'waiting'
        ? <div style={{ aspectRatio: '16 / 9', display: 'grid', placeItems: 'center', borderRadius: 12, background: 'rgba(255,255,255,0.06)', fontSize: 12, padding: 8, textAlign: 'center' }}>{source.text}</div>
        : <video ref={ref} src={source.src} controls playsInline preload="metadata" style={{ width: '100%', borderRadius: 12, background: '#000' }}
            // The file moved or renamed mid-upload: local playback stops (the server plays it once the upload is in)
            onError={() => { if (source.kind === 'local' && storageKey) markLocalFileLost(storageKey) }} />}
      <p className="text-sm font-semibold" style={{ marginTop: 6 }}>{moment.title || 'Moment'} <span style={{ opacity: 0.6, fontWeight: 400 }}>· {len}s</span></p>
    </div>
  )
}
