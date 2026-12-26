// Copy of mobileR src/editor/subedit/types.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
/**
 * Sub-edit's data. The cast comes from the scene reader on the iPhone
 * (modules/shortcut-engine/ios/SceneReader.swift); the plan is what the planner decides from it.
 * Boxes are fractions of the source picture from the top-left; times are source milliseconds.
 */

export interface CastSighting {
  /** The person */
  p: number
  x: number
  y: number
  w: number
  h: number
  /** Mouth openness, when readable */
  m?: number | null
  /** f: face seen · b: body seen (face turned away) · g: not seen, where they're headed */
  k: 'f' | 'b' | 'g'
  /** How sharp (in focus) the face is; higher is sharper (only compared within a frame) */
  q?: number | null
  /** How much the eye is drawn to the face (Vision's attention map, 0–1), every few frames */
  a?: number | null
  /** Mouth movement around this moment (change of openness per second), from every reading of it */
  v?: number | null
  /** Talking: how well their lips match the sound (LR-ASD); above 0 they're talking */
  s?: number | null
  /** Head turn (degrees; + facing the picture's right) */
  yw?: number | null
  /** Smile: the mouth corners' lift above the lips' middle (face heights ×100) */
  sm?: number | null
  /** Mouth width / face width */
  mw?: number | null
}

export interface CastFrame {
  t: number
  s: CastSighting[]
  /** Upper bodies seen (a table full of people too small for their faces to be found) */
  n?: number | null
  /** Text lines read in this frame [x, y, w, h] (fractions, top-left); present (maybe empty) only on frames that were read */
  tx?: number[][] | null
  /** The strings of the text lines in tx (same order) */
  ts?: string[] | null
  /** Arms and hands (Apple's body pose), about 4 times a second, one row per upper body: [shoulders' middle x,
   *  shoulders' y, shoulder width, wrists apart / shoulder width, forearms' lift (wrists above elbows / shoulder
   *  width), highest wrist above the shoulders / shoulder width, wrists' middle x, wrists' middle y]; -9 = not seen */
  hp?: number[][] | null
  /** Where the eye goes in the whole picture (Vision's attention map, every few frames): [x, y, spread across] */
  ac?: number[] | null
}

/** How alike the voice heard is to this person's, every `voiceStep` ms from the cast's start (null: nobody's heard). p −1: somebody who's never seen talking (a narrator) */
export interface CastVoice { p: number; like: (number | null)[] }

export interface CastPerson {
  id: number
  thumb?: string | null
  seenMs: number
  /** False for a face that never moves or changes (a poster, a photo) */
  alive: boolean
  bestMs: number
  bestBox: number[]
}

export interface Cast {
  version: number
  fps: number
  width: number
  height: number
  startMs: number
  endMs: number
  cuts: number[]
  /** The picture inside black bars [x, y, w, h] (fractions), when there are bars */
  picture?: number[] | null
  voice: number[]
  people: CastPerson[]
  frames: CastFrame[]
  voices?: CastVoice[] | null
  voiceStep?: number | null
  timings: Record<string, number>
  debug?: string[] | null
  /** The crowd heard, every 500 ms: [source ms, applause, clapping, laughter, cheering, crowd] (0–1) */
  crowd?: number[][] | null
}

export type ViewLayout = 'vertical' | 'split' | 'trio' | 'wide'

export interface FBox { x: number; y: number; w: number; h: number }

/** One box of a layout: where it sits on the clip (fractions of the canvas) and who it shows */
export interface PlanSlot {
  rect: FBox
  /** The person it follows (null: the wide view of everyone, or a shot with nobody) */
  person: number | null
  /** The crop of the source, frame by frame (one per cast frame in the section) */
  path: FBox[]
}

export interface PlanSection {
  /** Source ms, [start, end) */
  startMs: number
  endMs: number
  /** First and last cast frame (inclusive) */
  from: number
  to: number
  layout: ViewLayout
  people: number[]
  /** Everyone in the shot (people: those shown) */
  around: number[]
  /** The whole screen for someone talking on and on */
  solo?: boolean
  /** A tableful, too small for boxes: the whole picture */
  table?: boolean
  /** Who has the floor here (top box of a split, middle box of a trio); null: nobody in the picture, or not clear */
  talker?: number | null
  slots: PlanSlot[]
  /** Starts at a camera cut (or the clip's start) */
  atCut: boolean
  /** One person on purpose (the shot's main subject or speaker), whoever else is in the shot */
  single?: boolean
  /** Chosen by the person for this shot (SubEditOptions.shots): kept as it is */
  chosen?: boolean
  /** Film style: a single crop is never tighter than the whole frame's height (no zooming in) */
  film?: boolean
  /** Film style: the whole picture, because of a title wider than a crop or people spread wider than one */
  whole?: 'title' | 'spread'
  /** A cutaway the person placed (SubEditOptions.cutaways): a moment on someone's reaction, then back */
  cutaway?: { who: number | null; auto?: AutoReason }
}

export interface SubEditOptions {
  /** Who's talking (default): someone talking on and on gets the whole screen. Or everyone in the shot, always. Either way the talker has the main box. */
  follow: 'people' | 'talking'
  /** People left out (pictures, someone in the background) */
  exclude: number[]
  /** People merged: [from, into] */
  merge: [number, number][]
  /** Show only this person all through (vertical on them) */
  only: number | null
  /** Faces taken for pictures that the person says are real people */
  include: number[]
  /**
   * auto: worked out from the clip (a conversation, or a film/vlog cut from shot to shot).
   * film: one person per short shot, the talker or the main subject. podcast: always a conversation.
   */
  style?: 'auto' | 'film' | 'podcast'
  /**
   * Shots the person chose themselves, by where the shot starts (source ms, rounded: shotKey): who the
   * shot follows, or 'wide' for the whole picture. Every other shot is planned as usual.
   */
  shots?: Record<string, number | 'wide'>
  /** Cutaways the person placed: at a moment, the clip shows the tapped face alone for cutawayMs, then goes back */
  cutaways?: ManualCutaway[]
  /** How long each cutaway lasts (ms; default CUTAWAY_MS) */
  cutawayMs?: number
  /** Cutaways to the people beside the speaker when they react (namaste, a raised hand, the crowd clapping or laughing)
   *  or when the speaker turns to them; on unless false */
  autoCutaways?: boolean
  /** Automatic cutaways the person took out: the source ms they started at */
  skipCutaways?: number[]
}

/** Why an automatic cutaway is there: folded hands (namaste, thanks), a raised hand, the crowd, the speaker turning to them */
export type AutoReason = 'hands' | 'raised' | 'crowd' | 'turn'

/**
 * A cutaway the person placed: from atMs (source ms) on the face they tapped, kept by where it was (centre, fractions
 * of the whole frame) because at stage events one face's person number can change inside a shot; p is that number.
 */
export interface ManualCutaway { atMs: number; p: number; x: number; y: number; ms?: number; auto?: AutoReason }

export const CUTAWAY_MS = 1200

export const DEFAULT_OPTIONS: SubEditOptions = { follow: 'talking', exclude: [], merge: [], only: null, include: [], style: 'auto' }

export interface CheckReport {
  /** Frames checked × boxes */
  checked: number
  /** Problems found the first time, by kind */
  found: Record<string, number>
  /** Problems left after repairs (0 when the result is clean) */
  left: Record<string, number>
  /** The cutaways in the plan: where they start (source ms), on whom, and why (automatic) or placed by hand */
  cutaways?: { atMs: number; who: number | null; auto?: AutoReason }[]
}
