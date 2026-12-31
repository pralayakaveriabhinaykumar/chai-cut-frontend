// Simple Pro mode (spec 008, user 21 Dec 2026: "user simple easy flow where user dont need any learning curve"):
// a finished Pro edit opens in the editor with one video view and only the tools it needs, named the way a
// creator thinks. "All tools" brings the full editor back.

/** The editor's tools (EditorShell's rail and options panel) */
export type ToolId = 'enhance' | 'colour' | 'format' | 'subedit' | 'subjects' | 'hook' | 'frames' | 'captions' | 'transitions' | 'text' | 'templates' | 'media' | 'brolls'
  | 'music' | 'sound' | 'cleanup' | 'post' | 'thumbnail' | 'brand' | 'graphic' | 'effects'

/** A Pro edit's clip, by the title the worker gives it (jobs/pro_edit_clip.ts) */
export function isProEditTitle(title: string | null | undefined): boolean {
  return /^Pro edit:/.test(String(title ?? ''))
}

/** Simple mode is for a real Pro edit only — its title, or the chat it came from (the creator may rename it). A normal
 *  clip that has a graphic from the Effects tool keeps every tool. */
export function isSimplePro({ title, chat }: { title: string | null | undefined; chat: { chatId: string; editId: string } | null | undefined }): boolean {
  return isProEditTitle(title) || !!chat
}

/** The tools in Simple mode, in rail order (End card: Stage 6). Words is the editor's Captions tool showing the Pro
 *  edit's own captions (modules/editor/proWords.ts) */
export const SIMPLE_TOOLS: readonly ToolId[] = ['captions', 'effects', 'media', 'music']

const LABELS: Partial<Record<ToolId, string>> = { captions: 'Words', effects: 'Graphics', media: 'B-roll', music: 'Music',
  // (not on the rail: a picked graphic's panel, opened from Graphics or the video)
  graphic: 'Graphic' }

const HINTS: Partial<Record<ToolId, string>> = {
  captions: 'Fix any caption: click a line to go there, type to change it. Its timing stays the same.',
  effects: 'The cards, titles and big words in your video. Click one to change its words and colours.',
  media: 'The clips shown over you. Click one to swap it for another clip or take it out.',
  music: 'The music under your video: change it, make it quieter, or take it out.',
  graphic: 'Change its words and colours, or remove it. Drag it on the video to move it.',
}

/** A Simple tool's one-line explanation (behind its ⓘ); null when it is not one of its tools */
export function simpleHint(tool: ToolId): string | null {
  return HINTS[tool] ?? null
}

/** A tool's name in Simple mode; null when it is not one of its tools */
export function simpleLabel(tool: ToolId): string | null {
  return LABELS[tool] ?? null
}

/** The chat a version belongs to: its first message, up the parent_id chain (a loop in bad data stops) */
export function chatRootOf(rows: { id: string; parent_id: string | null }[], editId: string): string {
  const parent = new Map(rows.map(r => [r.id, r.parent_id]))
  let at = editId
  for (let i = 0; i <= rows.length; i++) {
    const up = parent.get(at)
    if (!up) return at
    at = up
  }
  return at
}

/** The full-screen / split graphic showing at `ms` (a click on the video picks it): inside one of its parts */
export function sceneAt<S extends { videoId: string; parts: string[] }>(scenes: S[], parts: { id: string; start_ms: number; end_ms: number }[], ms: number): S | null {
  const at = new Map(parts.map(p => [p.id, p]))
  return scenes.find(s => s.parts.some(id => { const p = at.get(id); return !!p && ms >= p.start_ms && ms < p.end_ms })) ?? null
}

/** A full-screen-part graphic's shape: 'split' when it shares the screen with the speaker — the worker draws the speaker
 *  inside it (spec.placement 'presenter': split_top, inset_cards…) and the video under it is not meant to be seen, so
 *  it can't be taken out here (a chat change makes the edit again); 'full' when it is the whole screen (the end card) */
export function sceneShape(spec: { [k: string]: unknown } | null | undefined): 'split' | 'full' {
  return spec?.placement === 'presenter' ? 'split' : 'full'
}

/** A block's place on the Simple timeline: [left %, width %] of the video — at least 0.6 % wide (clickable), inside it */
export function spanPct(startMs: number, endMs: number, totalMs: number, minPct = 0.6): [number, number] {
  if (!(totalMs > 0)) return [0, 0]
  const r = (v: number) => Math.round(v * 100) / 100
  const a = Math.max(0, Math.min(startMs, totalMs)), b = Math.max(a, Math.min(endMs, totalMs))
  const w = Math.max(minPct, ((b - a) / totalMs) * 100)
  const left = Math.min((a / totalMs) * 100, 100 - w)
  return [r(Math.max(0, left)), r(w)]
}

/** A track under the video: music (the song, 5 s and longer) or a sound effect (a short whoosh / page turn at a graphic) */
export function audioKind(lengthMs: number): 'music' | 'sound' {
  return lengthMs >= 5000 ? 'music' : 'sound'
}

/** A sound's name from its file: "67_page-turn.wav" → "page turn" */
export function soundName(path: string): string {
  const file = String(path ?? '').split('/').pop() ?? ''
  const name = file.replace(/\.[a-z0-9]+$/i, '').replace(/^\d+_/, '').replace(/[-_]+/g, ' ').trim()
  return name || 'sound'
}

/** The level sliders' range in loudness: 100 = full volume (0 dB) … 1 = -48 dB; 0 = silent */
const LEVEL_DB = 48
/** A volume (0–1) as a level 0–100 that sounds even step to step */
export function levelOf(volume: number): number {
  if (!(volume > 0)) return 0
  const db = 20 * Math.log10(Math.min(1, volume))
  return Math.max(1, Math.round(100 + (db / LEVEL_DB) * 99))
}
/** A level 0–100 as a volume (0–1) */
export function volumeOf(level: number): number {
  if (!(level > 0)) return 0
  const db = ((Math.min(100, level) - 100) / 99) * LEVEL_DB
  return Math.round(10 ** (db / 20) * 10000) / 10000
}

/** What the chat says after a change is sent about the edits made in the editor (spec 008 stage 7); null: nothing to say */
export function handEditsNote(r: { kept?: boolean; notKept?: string[]; older?: boolean }): string | null {
  const not = r.notKept ?? []
  const list = not.length > 1 ? `${not.slice(0, -1).join(', ')} and ${not[not.length - 1]}` : not[0]
  if (r.kept) return not.length ? `Your edits from the editor go with this change — except ${list}: make ${not.length > 1 ? 'those' : 'it'} again after it.` : 'Your edits from the editor go with this change.'
  if (not.length) return `${list.charAt(0).toUpperCase()}${list.slice(1)} from the editor can't go with a change: make ${not.length > 1 ? 'those' : 'it'} again after it.`
  if (r.older) return 'This version was made before edits from the editor could go with a change: the change starts from the edit as it was made.'
  return null
}
