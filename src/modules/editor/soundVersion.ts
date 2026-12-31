'use client'

import { create } from 'zustand'

/**
 * Which cleaned sound the clip plays (Clean sound, useCleanSound.ts): a version's id, null for the clip's own sound. The clip's record on
 * the server is what counts; this is it as the editor's undo knows it (history.ts), so Ctrl+Z goes through the same versions.
 */
export const useSoundVersion = create<{ id: string | null }>(() => ({ id: null }))
