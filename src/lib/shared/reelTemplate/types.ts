/**
 * "Use template" (spec 014), Stage 2: a template read from a reel + the user's own video(s) -> what saveClip takes.
 * Everything in this folder is pure: no network, no database, no clock, no random numbers; the same input gives the same
 * output. The template's own shape and its checker are in template.ts (the same as the worker's lib/reelTemplate.ts).
 */
import type { TextOverlay } from '../types'
import type { ReelTemplate } from './template'

/** One video the user picked, with what we already know about it. Times are in that video. Empty lists = not known */
export interface SourceVideo {
  id: string
  duration_ms: number
  width: number
  height: number
  words: { start_ms: number; end_ms: number; text: string }[]
  /** where its own picture changes */
  cuts: number[]
  /** the main face at some moments, as fractions of the picture */
  faces: { t_ms: number; x: number; y: number; w: number; h: number }[]
  /** parts already judged good, best first or not: higher = better */
  good: { start_ms: number; end_ms: number; score: number }[]
  /** the picture inside black bars, as fractions; left out = the whole frame or not known */
  picture_box?: { x: number; y: number; w: number; h: number }
}

/** One slot on the clip's timeline, on whole frames of the export */
export interface Piece {
  /** index in template.slots */
  slot: number
  start_frame: number
  end_frame: number
  start_ms: number
  end_ms: number
  speed: number
  /** how it begins; the first piece: a cut of 0 ms */
  transition_in: { type: string; ms: number }
}

/** What fills a piece: from source_ms on, for its length x speed. Nothing after a missing moment: slots are dropped from the end */
export interface Moment { video_id: string; source_ms: number }

/** A small "check this" note for the editor */
export interface CheckNote { kind: 'cut' | 'layout' | 'transition' | 'text' | 'font' | 'captions' | 'look' | 'music'; at_ms: number; index: number; score: number }

/** timeline.ts */
export type PlanTimeline = (t: ReelTemplate, fps: number, beats?: number[]) => Piece[]
/** moments.ts */
export type PickMoments = (pieces: readonly Piece[], videos: readonly SourceVideo[]) => Moment[]
/** A part of the clip's frame that is taken while it lasts: the face, the captions. Box: left, top, width, height as fractions of the 9:16 frame */
export interface Busy { what: 'face' | 'captions'; start_ms: number; end_ms: number; box: [number, number, number, number] }

/** texts.ts: pieces are only those that are filled; a text that starts after the last one is left out, a longer one is cut */
export type PlaceTexts = (t: ReelTemplate, pieces: readonly Piece[], newId: () => string, busy?: readonly Busy[]) => Omit<TextOverlay, 'clip_id'>[]
