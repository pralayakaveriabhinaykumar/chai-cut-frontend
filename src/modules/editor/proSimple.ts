// Simple Pro mode (spec 008, user 21 Dec 2026: "user simple easy flow where user dont need any learning curve"):
// a finished Pro edit opens in the editor with one video view and only the tools it needs, named the way a
// creator thinks. "All tools" brings the full editor back.

/** The editor's tools (EditorShell's rail and options panel) */
export type ToolId = 'format' | 'subjects' | 'hook' | 'frames' | 'captions' | 'transitions' | 'text' | 'templates' | 'media' | 'brolls'
  | 'music' | 'cleanup' | 'post' | 'thumbnail' | 'brand' | 'graphic' | 'effects'

/** A Pro edit's clip, by the title the worker gives it (jobs/pro_edit_clip.ts) */
export function isProEditTitle(title: string | null | undefined): boolean {
  return /^Pro edit:/.test(String(title ?? ''))
}

/** Simple mode is for a real Pro edit only — its title, or the chat it came from (the creator may rename it). A normal
 *  clip that has a graphic from the Effects tool keeps every tool. */
export function isSimplePro({ title, chat }: { title: string | null | undefined; chat: { chatId: string; editId: string } | null | undefined }): boolean {
  return isProEditTitle(title) || !!chat
}

/** The tools in Simple mode, in rail order (Words: Stage 3, End card: Stage 6) */
export const SIMPLE_TOOLS: readonly ToolId[] = ['effects', 'media', 'music']

const LABELS: Partial<Record<ToolId, string>> = { effects: 'Graphics', media: 'B-roll', music: 'Music' }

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
