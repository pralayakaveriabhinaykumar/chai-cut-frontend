'use client'

// The reel to copy where it was not sent as one (REF_FOLLOW on the server): a video chosen as the song is asked about, and the plan card has a
// place for the reel their message speaks of.
import { useEffect, useRef, useState } from 'react'

const JSON_TYPE = { 'Content-Type': 'application/json' }
/** One video to storage, as a style reference. Throws with the site's words */
export async function putReel(file: File, onPct: (n: number) => void, signal: AbortSignal): Promise<{ key: string; name: string }> {
  if (!file.type.startsWith('video/')) throw new Error('Choose a video for the reference.')
  const r = await fetch('/api/pro-edit/reference', { method: 'POST', headers: JSON_TYPE, body: JSON.stringify({ name: file.name, type: file.type, size: file.size }), signal }), d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? 'Could not add the reference.')
  await new Promise<void>((yes, no) => {
    const x = new XMLHttpRequest(), bad = () => no(new Error('Upload failed. Try again.'))
    x.open('PUT', d.url); x.setRequestHeader('Content-Type', file.type)
    x.upload.onprogress = e => { if (e.lengthComputable) onPct(Math.round(e.loaded / e.total * 100)) }
    x.onload = () => x.status < 300 ? yes() : bad(); x.onerror = bad; x.onabort = bad
    signal.addEventListener('abort', () => x.abort(), { once: true })
    x.send(file)
  })
  return { key: d.key, name: file.name }
}

/** …and into the plan on the screen. moved: that plan is not the one there now */
export async function reelToPlan(chatId: string, round: number | undefined, file: File, song: true | undefined, onPct: (n: number) => void, signal: AbortSignal, moved: () => void): Promise<string | null> {
  try {
    const reference = { ...await putReel(file, onPct, signal), ...(song ? { song } : {}) }
    const r = await fetch(`/api/pro-edit/${chatId}/reference`, { method: 'POST', headers: JSON_TYPE, body: JSON.stringify({ reference, round: round ?? 0 }), signal })
    if (r.ok || r.status === 409) moved()
    return r.ok ? null : (await r.json().catch(() => null))?.error ?? 'Could not add the reference.'
  } catch (e) { return signal.aborted ? null : e instanceof Error && !(e instanceof TypeError) ? e.message : 'That did not work. Check your internet, then try again.' }
}

export function VideoAsSong({ name, onCopy, onSong, onCancel, locked }: { name: string; onCopy: () => void; onSong: () => void; onCancel: () => void; locked?: boolean }) {
  return (
    <div className="rs" data-video-song>
      <div className="rs-ask" role="group" aria-labelledby="rs-video">
        <b id="rs-video">Is this a reel to copy, or only its song?</b>
        <div className="rs-buttons">
          <button type="button" disabled={locked} onClick={onCopy}>Copy its style and song</button>
          <button type="button" disabled={locked} onClick={onSong}>Only its song</button>
          <button type="button" className="rs-x" disabled={locked} onClick={onCancel}>Cancel</button>
        </div>
        <p>{name}. Only use music you have the right to use.</p>
      </div>
    </div>
  )
}

/** On the plan card. file: chosen elsewhere on it already */
export function AddReel({ chatId, round, which, disabled, onAdded }: { chatId: string; round?: number; /** The card asks which clip it is */ which: boolean; disabled?: boolean; onAdded: () => void }) {
  const input = useRef<HTMLInputElement>(null), going = useRef<AbortController | null>(null), [pct, setPct] = useState<number | null>(null), [error, setError] = useState<string | null>(null)
  useEffect(() => () => going.current?.abort(), [])
  async function add(file: File) {
    const me = going.current = new AbortController()
    setError(null); setPct(0)
    const bad = await reelToPlan(chatId, round, file, undefined, setPct, me.signal, onAdded)
    if (going.current !== me || me.signal.aborted) return
    setError(bad); setPct(null)
  }
  return (
    <section className="rs rs--card" aria-label="The reel to copy" data-add-reel>
      <b>{which ? 'Not among your clips?' : 'You speak of a reference video, and it is not here'}</b>
      <div className="rs-buttons"><button type="button" disabled={disabled || pct !== null} onClick={() => input.current?.click()}>{pct === null ? '✦ Add the reel to copy' : `Adding it, ${pct}%`}</button></div>
      <p>I make a new plan with it. Your clips are not read again.</p>
      {error && <p className="pe-failed" role="alert">{error}</p>}
      <input ref={input} type="file" accept="video/*" hidden aria-label="Reel to copy" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void add(f) }} />
    </section>
  )
}
