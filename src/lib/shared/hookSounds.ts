// Spec 013 (user, 23 Dec: "replace the old sound … the same way as the hook's transition … show them on the timeline
// too, like other sounds"). The hook engine hands over the hook WITHOUT its sound effects plus a list of them; each
// becomes an ordinary sound piece (AudioTrack) at its spot, tagged as the hook's (the tag is kept beside the clip:
// clips.layers.hookSounds, id → tag, like the sound rows in clips.layers.lanes). The Hook panel lists them: Change (a
// library sound REPLACES it at the same spot), Remove, Back to the hook's own sounds. Pure: no React, no DB.
import type { AudioTrack } from './types'

/** One effect as the engine hands it over: hook time, its own small file at its level, its loudness */
export interface HookSound {
  slot: number
  name: string
  at_ms: number
  ms: number
  storage_path: string
  /** Its loudness (LUFS) as mixed; null: not measured (the replacement plays at volume 1) */
  lufs: number | null
}

/** Kept beside the clip for each of the hook's pieces: whose it is and what the engine's own was */
export interface HookSoundTag {
  hook: string
  slot: number
  name: string
  own: string
  own_ms: number
  lufs: number | null
}

/** The sound library's files are all levelled to this loudness (sound-library/_tools/build_library.py) */
export const LIBRARY_LUFS = -16

const LABELS: Record<string, string> = {
  bright_hit: 'Hit', boom: 'Boom', riser_hit: 'Riser', whoosh_light: 'Whoosh', swish: 'Swish', pop: 'Pop',
  click: 'Click', tick_clean: 'Tick', shutter: 'Camera shutter', drone: 'Background drone', dark_crash: 'Crash',
  rewind: 'Rewind sound', low_hit: 'Low hit', rise: 'Rise', swell: 'Air swell', heartbeat: 'Heartbeat', glitch: 'Glitch', scan: 'Scan', flash: 'Flash',
}

/** The name the user sees: "Hit", "Rewind sound"; a new one → its words, first letter capital */
export function hookSoundLabel(name: string): string {
  if (LABELS[name]) return LABELS[name]
  const words = name.replace(/[_-]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : 'Sound effect'
}

/** The hook's effects as sound pieces in the clip, the hook starting at startMs. None for an old hook (no list) */
export function hookSoundPieces(
  sounds: HookSound[] | null | undefined,
  o: { clipId: string; hookVideoId: string; startMs: number; newId: () => string },
): Array<{ track: AudioTrack; tag: HookSoundTag }> {
  return (sounds ?? []).filter(s => s.ms > 0 && s.storage_path).map(s => ({
    track: {
      id: o.newId(), clip_id: o.clipId, storage_path: s.storage_path,
      start_ms: o.startMs + s.at_ms, end_ms: o.startMs + s.at_ms + s.ms, offset_ms: 0,
      volume: 1, duck_under_speech: false, fade_in: false, fade_out: false,
    },
    tag: { hook: o.hookVideoId, slot: s.slot, name: s.name, own: s.storage_path, own_ms: s.ms, lufs: s.lufs ?? null },
  }))
}

/** "Change": the picked library sound REPLACES the piece where it is now; it plays at most the engine's effect's length
 * (a longer sound fades out there), at the effect's loudness (at most volume 1: the preview's limit) */
export function useSoundFor(track: AudioTrack, tag: HookSoundTag, pick: { storage_path: string; ms: number }): AudioTrack {
  const len = Math.min(tag.own_ms, Math.max(1, pick.ms))
  const volume = tag.lufs == null ? 1 : Math.min(1, Math.max(0.05, 10 ** ((tag.lufs - LIBRARY_LUFS) / 20)))
  return {
    ...track, storage_path: pick.storage_path, offset_ms: 0, end_ms: track.start_ms + len,
    volume, fade_in: false, fade_out: pick.ms > tag.own_ms,
  }
}

/** "Back to the hook's own": the engine's file again, where the piece is now */
export function ownSoundFor(track: AudioTrack, tag: HookSoundTag): AudioTrack {
  return { ...track, storage_path: tag.own, offset_ms: 0, end_ms: track.start_ms + tag.own_ms, volume: 1, fade_in: false, fade_out: false }
}

/** The hook's effects with no piece of theirs left in the clip (removed by the user): put back by "Back to own" */
export function missingHookSounds(sounds: HookSound[], hookVideoId: string, tracks: AudioTrack[], tags: Record<string, HookSoundTag>): HookSound[] {
  const have = new Set(tracks.map(t => tags[t.id]).filter(t => t && t.hook === hookVideoId).map(t => t!.slot))
  return sounds.filter(s => !have.has(s.slot))
}

/** The tags kept beside the clip (clips.layers.hookSounds), only well-formed ones */
export function savedHookSounds(layers: unknown): Record<string, HookSoundTag> {
  const raw = (layers as { hookSounds?: unknown } | null)?.hookSounds
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, HookSoundTag> = {}
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = v as Partial<HookSoundTag> | null
    if (t && typeof t.hook === 'string' && Number.isInteger(t.slot) && typeof t.name === 'string' && typeof t.own === 'string'
      && typeof t.own_ms === 'number' && (t.lufs === null || typeof t.lufs === 'number')) {
      out[id] = { hook: t.hook, slot: t.slot as number, name: t.name, own: t.own, own_ms: t.own_ms, lufs: t.lufs ?? null }
    }
  }
  return out
}

/** A hook effect file of this user's (the worker's hooks/<user>/<clip>/<hook>[-n]_fx<k>.wav): the editor gets a playable
 *  link for it as for a stored song. Anything else (another user's, the hook video, a path with ..) is not signed */
export function isHookSoundFile(path: string, userId: string): boolean {
  if (!userId || path.includes('..')) return false
  const esc = userId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^hooks/${esc}/[^/]+/[^/]+_fx[0-7]\\.wav$`).test(path)
}

/** Saving: only the tags of pieces still in the clip */
export function keptHookSounds(tags: Record<string, HookSoundTag>, tracks: AudioTrack[]): Record<string, HookSoundTag> {
  const ids = new Set(tracks.map(t => t.id))
  return Object.fromEntries(Object.entries(tags).filter(([id]) => ids.has(id)))
}

/** A library sound's name from its file ("audio/<user>/<key>--Awkward-Cricket.mp3", as importSound saves it): the
 *  dashes back to spaces; a file with no name kept in it → "Library sound" */
export function librarySoundName(path: string): string {
  const file = String(path ?? '').split('/').pop() ?? ''
  const i = file.indexOf('--')
  const name = i > 0 ? file.slice(i + 2).replace(/\.[a-z0-9]+$/i, '').replace(/-+/g, ' ').trim() : ''
  return name || 'Library sound'
}

/** What the Hook panel lists: this hook's sound pieces in the clip, in time order; changed = not the engine's own now:
 *  then the label is the new sound's name and was = the effect it replaced (user, 24 Dec: not "Riser · changed") */
export function hookSoundRows(tracks: AudioTrack[], tags: Record<string, HookSoundTag>, hookVideoId: string | null):
  Array<{ id: string; label: string; changed: boolean; was?: string; start_ms: number }> {
  if (!hookVideoId) return []
  return tracks.filter(t => tags[t.id]?.hook === hookVideoId)
    .sort((a, b) => a.start_ms - b.start_ms)
    .map(t => {
      const own = hookSoundLabel(tags[t.id].name)
      return t.storage_path !== tags[t.id].own
        ? { id: t.id, label: librarySoundName(t.storage_path), changed: true, was: own, start_ms: t.start_ms }
        : { id: t.id, label: own, changed: false, start_ms: t.start_ms }
    })
}

/** Saving: the clip's rows with the tags of the hook's pieces still in it (clips.layers.hookSounds); none → as it was */
export function withHookSounds<L extends object>(layers: L | null, tags: Record<string, HookSoundTag>, tracks: AudioTrack[]):
  L | { v: 1; rows: string[]; cut: never[]; parts: string[]; hookSounds: Record<string, HookSoundTag> } | null {
  const kept = keptHookSounds(tags, tracks)
  if (!Object.keys(kept).length) return layers
  return { ...(layers ?? { v: 1 as const, rows: [], cut: [], parts: [] }), hookSounds: kept } as L & { hookSounds: Record<string, HookSoundTag> }
}

/**
 * The effects of the hook being put in the clip (24 Dec, QA): its own list (a picked look's), else that of its look
 * (the server lists them on the looks only, and after Make hook, Put in clip, Try another or a style change the
 * editor puts the hook in from the hook itself), else none (a hook made before 23 Dec has them inside it)
 */
export function soundsOfHookGoingIn<S>(h: { hook_video_id?: string | null; sounds?: S[]; looks?: Array<{ video_id: string; sounds?: S[] }> }): S[] {
  if (!h.hook_video_id) return []
  return h.sounds ?? h.looks?.find(l => l.video_id === h.hook_video_id)?.sounds ?? []
}
