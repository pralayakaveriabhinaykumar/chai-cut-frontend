/**
 * Sub-edit's state from the clip's latest auto track_subjects job (server/services/subjects.ts subEditStatus), and
 * what the clip board shows for it. No database or React here, so it is tested on its own (subEditState.test.ts).
 *
 * Origin: 'mmc' when Make my clips queued the job after the clips were saved (the worker's MMC_SUBEDIT_AFTER=on,
 * payload.from_mmc true), else 'button' (the clip board's Sub-edit, the editor's Sub-edit panel). A Make my clips
 * job that fails (no people, or anything else) shows nothing: the clip just keeps the framing it was made with.
 */

export interface SubEditState {
  /** stopped: the user pressed Stop */
  status: 'none' | 'queued' | 'processing' | 'done' | 'failed' | 'stopped'
  /** Who started the latest job: Make my clips, or a person pressing Sub-edit */
  origin: 'mmc' | 'button'
  error: string | null
  /** While it works: how long since the worker started on it (ms) */
  elapsed_ms: number | null
  /** While it waits for the worker: how many jobs are ahead of it */
  ahead: number | null
  /** About how long the work itself takes for this clip (ms), not counting waiting for the worker */
  estimate_ms: number
}

/** What the worker writes on a stopped Sub-edit (track_subjects.ts STOPPED) */
export const STOPPED = 'Stopped by the user'

/** The job's columns subEditStatus reads (from_mmc: payload->>'from_mmc', text) */
export interface SubEditJobRow {
  status: string
  error: string | null
  /** ms since the claim (updated_at) */
  working: number
  ahead: number
  from_mmc: string | null
}

export function subEditStateOf(job: SubEditJobRow | undefined, estimate_ms: number): SubEditState {
  const origin: SubEditState['origin'] = job?.from_mmc === 'true' ? 'mmc' : 'button'
  const quiet = { error: null, elapsed_ms: null, ahead: null, estimate_ms }
  if (!job) return { status: 'none', origin, ...quiet }
  if (job.status === 'failed' && job.error === STOPPED) return { status: 'stopped', origin, ...quiet }
  // Make my clips' own Sub-edit: a failure is not the person's to fix; the clip stays as it was
  if (job.status === 'failed' && origin === 'mmc') return { status: 'none', origin, ...quiet }
  const status = job.status as SubEditState['status']
  return {
    status, origin, estimate_ms,
    // The worker's error is for the logs; the user gets the reason in plain words when there is one
    error: status === 'failed' ? plainError(job.error) : null,
    elapsed_ms: status === 'processing' ? Math.round(Number(job.working)) : null,
    ahead: status === 'queued' ? Number(job.ahead) : null,
  }
}

function plainError(e: string | null): string {
  if (e && /No people could be found|No one could be followed/.test(e)) return 'No people could be found in this clip.'
  return 'Sub-edit didn\u2019t work this time. Try again.'
}

/**
 * The clip board's card: 'framing', a small calm "People framing…" line for Make my clips' own Sub-edit (the card
 * stays usable); 'working', the usual Sub-editing overlay; 'none', nothing.
 */
export function subEditLook(s: { busy: boolean; origin: SubEditState['origin'] }, mmcAfterOn: boolean): 'none' | 'working' | 'framing' {
  if (!s.busy) return 'none'
  return mmcAfterOn && s.origin === 'mmc' ? 'framing' : 'working'
}

/** The site's switch NEXT_PUBLIC_MMC_SUBEDIT_AFTER (default off): pass process.env.NEXT_PUBLIC_MMC_SUBEDIT_AFTER */
export const mmcSubEditAfterOn = (v: string | undefined) => v === 'on'
