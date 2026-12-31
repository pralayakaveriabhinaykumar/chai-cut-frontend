'use client'

import { create } from 'zustand'
import { cleanLook, goTo, keepVersion, type ClipLook, type EnhanceChoice, type Grade, type LookRead } from '@/lib/shared/look'

/** A clip's enhancement and colour (clips.look) as the editor holds it, and what the worker measured in its footage. Undo, auto-save and
 *  the preview's drawing all read this; the export reads what was saved */
interface LookState {
  look: ClipLook | null
  read: LookRead | null
  /** "Before" is held: the preview shows the footage as filmed */
  before: boolean
  /** The footage is being measured; what went wrong with it, in words for the creator */
  checking: boolean
  failed: string | null
  /** The last picture could not be drawn: the preview shows the footage as filmed (draw.ts) */
  broken: boolean
}
export const useLookStore = create<LookState>(() => ({ look: null, read: null, before: false, checking: false, failed: null, broken: false }))
export const setLook = (look: ClipLook | null) => useLookStore.setState({ look: cleanLook(look) })

/** Counts clips opened: a check that ends after its clip was left changes nothing in the next one */
let opened = 0

/** A clip just opened: what is saved with it (columns the worker adds once a switch is on) */
export function openLook(clip: { video_id?: unknown; look?: unknown; look_read?: unknown }, on: { enhance: boolean; colour: boolean }) {
  const r = clip.look_read as { status?: string; video_id?: string; read?: LookRead } | null | undefined
  const l = on.enhance || on.colour ? cleanLook(clip.look) : null
  useLookStore.setState({ look: l && !(on.enhance && on.colour) ? only(l, on) : l, read: on.enhance && r?.status === 'done' && r.video_id === clip.video_id && r.read?.v === 2 ? r.read : null, before: false, checking: false, failed: null, broken: false })
  opened++
}
function only(l: ClipLook, on: { enhance: boolean; colour: boolean }): ClipLook | null {
  return cleanLook({ enhance: on.enhance ? l.enhance : null, grade: on.colour ? l.grade : null, trail: { ...(on.enhance ? { enhance: l.trail?.enhance } : {}), ...(on.colour ? { grade: l.trail?.grade } : {}) },
    parts: l.parts.map(p => ({ a: p.a, b: p.b, ...(on.enhance && p.enhance !== undefined ? { enhance: p.enhance } : {}), ...(on.colour && p.grade !== undefined ? { grade: p.grade } : {}) })) })
}

/** Sets the enhancement or the grade of the whole clip (part null) or of one part of the source video */
export function changeLook(look: ClipLook | null, part: { a: number; b: number } | null, change: Partial<Pick<ClipLook, 'enhance' | 'grade'>>): ClipLook | null {
  const l = look ?? { enhance: null, grade: null, parts: [] }
  if (!part) {
    // (the whole clip: its parts' own go with it, or a tap would seem to do nothing there)
    const drop = Object.keys(change) as ('enhance' | 'grade')[]
    return cleanLook({ ...l, ...change, parts: l.parts.map(p => { const q = { ...p }; for (const k of drop) delete q[k]; return q }) })
  }
  const { a, b } = { a: Math.round(part.a), b: Math.round(part.b) }
  const own = l.parts.find(p => p.a === a && p.b === b)
  return cleanLook({ ...l, parts: [...l.parts.filter(p => p !== own), { a, b, ...own, ...change }] })
}

/** A press in a panel: the change, kept as a version to step back and forward through; one made before is gone back to, never made twice.
 *  `sliding`: goes on with the last one of the same name */
function make(tool: 'enhance' | 'grade', next: ClipLook | null, name: string, sliding = false) {
  const look = useLookStore.getState().look, made = keepVersion(next, tool, name, sliding), t = made?.trail?.[tool]
  const what = (m: { all: unknown; parts: unknown }) => JSON.stringify([m.all, m.parts])
  const old = sliding || !t ? -1 : (look?.trail?.[tool]?.made ?? []).findIndex(m => what(m) === what(t.made[t.at - 1]))
  setLook(old >= 0 ? goTo(look, tool, old + 1) : made)
}
export const makeEnhance = (part: { a: number; b: number } | null, enhance: EnhanceChoice | null, name: string) =>
  make('enhance', changeLook(useLookStore.getState().look, part, { enhance }), name)
export const makeGrade = (part: { a: number; b: number } | null, grade: Grade | null, name: string, sliding = false) =>
  make('grade', changeLook(useLookStore.getState().look, part, { grade }), name, sliding)

type ReadState = { status: string; error?: string | null; read: LookRead | null }

/** Has the worker measure the footage (nothing is changed by it); what it found is in the store */
export async function checkFootage(clipId: string, range: [number, number], every = 2000): Promise<void> {
  if (useLookStore.getState().checking) return
  const mine = opened, here = () => mine === opened, url = `/api/clips/${clipId}/look`
  useLookStore.setState({ checking: true, failed: null })
  const ask = async (init?: RequestInit) => {
    const res = await fetch(url, init), d = await res.json().catch(() => null) as ReadState | null
    if (!res.ok || !d) throw new Error(d?.error ?? 'This video could not be checked. Try again in a minute.')
    return d
  }
  try {
    let d = await ask({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start_ms: range[0], end_ms: range[1] }) })
    let lost = 0
    for (const end = Date.now() + 16 * 60_000; here() && (d.status === 'queued' || d.status === 'running') && Date.now() < end;) {
      await new Promise(r => setTimeout(r, every))
      // (a dropped connection is waited out: the check goes on without us)
      try { d = await ask(); lost = 0 } catch (e) { if (++lost > 10) throw e }
    }
    if (!here()) return
    if (d.status === 'unavailable') throw new Error('Enhancing isn’t ready on our side yet. Nothing was changed.')
    if (d.status !== 'done' || !d.read) throw new Error(d.error ?? 'This is taking too long. Nothing was changed. Try again in a few minutes.')
    useLookStore.setState({ read: d.read })
  } catch (e) {
    if (here()) useLookStore.setState({ failed: e instanceof TypeError ? 'The connection dropped. Nothing was changed. Try again.' : e instanceof Error ? e.message : String(e) })
  } finally { if (here()) useLookStore.setState({ checking: false }) }
}
