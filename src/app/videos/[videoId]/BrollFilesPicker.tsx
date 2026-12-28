'use client'

import { useEffect, useState } from 'react'

/**
 * Make my clips ▸ B-rolls ▸ Your files (2026-12-28 plan, stage 11; NEXT_PUBLIC_AI_BROLL_FILES=on): up to 10 of the
 * creator's own photos and videos from their Media library, for the AI B-roll to use where they fit what is said
 * (1 credit a file, held with the run). The worker reads each once (lib/aiBrollUploads.ts).
 */
export const MAX_BROLL_FILES = 10
export const filesShown = () => process.env.NEXT_PUBLIC_AI_BROLL_FILES === 'on'

type Item = { kind: 'video' | 'image' | 'audio'; id: string; name: string; url: string | null }

export function BrollFilesPicker({ picked, onDone, onClose }: { picked: string[]; onDone: (ids: string[]) => void; onClose: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sel, setSel] = useState<string[]>(picked)
  useEffect(() => {
    let gone = false
    fetch('/api/media').then(r => (r.ok ? r.json() : Promise.reject(new Error('Could not load your files'))))
      .then((j: { items?: Item[] }) => { if (!gone) setItems((j.items ?? []).filter(i => i.kind === 'video' || i.kind === 'image')) })
      .catch(e => { if (!gone) setError(e instanceof Error ? e.message : 'Could not load your files') })
    return () => { gone = true }
  }, [])
  const toggle = (id: string) => setSel(s => (s.includes(id) ? s.filter(x => x !== id) : s.length >= MAX_BROLL_FILES ? s : [...s, id]))
  return (
    <div role="dialog" aria-modal="true" aria-label="Your files for B-roll" className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgb(0 0 0 / 0.6)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-lg rounded-xl p-4 flex flex-col gap-3" style={{ background: '#16161c', color: '#fff', maxHeight: '80vh' }}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[15px] font-bold">Your files for B-roll</h2>
          <span className="text-[12px]" style={{ color: 'rgb(255 255 255 / 0.6)' }}>{sel.length} of {MAX_BROLL_FILES}</span>
        </div>
        <p className="text-[12px] leading-snug" style={{ color: 'rgb(255 255 255 / 0.6)' }}>
          Photos and videos from your Media library. The AI puts one in where it fits what is said, each at most once a clip. 1 credit a file.
        </p>
        {error && <p role="alert" className="text-[12px]" style={{ color: 'rgb(248 113 113)' }}>{error}</p>}
        <div className="grid grid-cols-4 gap-2 overflow-y-auto" style={{ minHeight: 80 }}>
          {items === null && !error && <span className="col-span-4 text-[12px]" style={{ color: 'rgb(255 255 255 / 0.6)' }}>Loading…</span>}
          {items?.length === 0 && <span className="col-span-4 text-[12px]" style={{ color: 'rgb(255 255 255 / 0.6)' }}>No photos or videos in your Media library yet: add them in the editor&apos;s Media tab.</span>}
          {items?.map(i => {
            const on = sel.includes(i.id)
            return (
              <button key={i.id} type="button" onClick={() => toggle(i.id)} aria-pressed={on} title={i.name}
                className="relative rounded-lg overflow-hidden aspect-square" style={{ outline: on ? '3px solid #FFD166' : '1px solid rgb(255 255 255 / 0.15)', background: '#0b0b0e' }}>
                {i.url && (i.kind === 'image'
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={i.url} alt="" className="w-full h-full object-cover" />
                  : <video src={i.url} muted playsInline preload="metadata" className="w-full h-full object-cover" />)}
                <span className="absolute left-1 bottom-1 text-[10px] px-1 rounded" style={{ background: 'rgb(0 0 0 / 0.6)' }}>{i.kind === 'video' ? 'Video' : 'Photo'}</span>
                {on && <span className="absolute right-1 top-1 text-[11px] font-bold px-1.5 rounded" style={{ background: '#FFD166', color: '#111' }}>✓</span>}
              </button>
            )
          })}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 px-3 rounded-lg text-[13px] font-semibold" style={{ background: 'rgb(255 255 255 / 0.08)' }}>Cancel</button>
          <button type="button" onClick={() => onDone(sel)} className="h-9 px-3 rounded-lg text-[13px] font-bold" style={{ background: '#FFD166', color: '#111' }}>
            {sel.length ? `Use ${sel.length} file${sel.length === 1 ? '' : 's'}` : 'Use none'}
          </button>
        </div>
      </div>
    </div>
  )
}
