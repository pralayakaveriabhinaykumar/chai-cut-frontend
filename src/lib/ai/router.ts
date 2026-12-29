/**
 * One AI router (spec 015 FR-13, T090): each task names its model and its ladder, and a busy answer steps down
 * the ladder instead of failing the job:
 *
 *   key (AI Studio, Gemini API key) → vertex → vertex-priority (Priority PayGo) → gemini-api (the key's older
 *   path, only where there is no Vertex) → open (a hosted open model, ONLY where tested at parity: none yet,
 *   so no task marks it and it is never used) → busy mode (the limiter's flag: features skip extras)
 *
 * AI_ROUTER=on switches it. Unset (the default) askGemini (lib/gemini.ts) runs exactly as before this file existed.
 * Wired inside lib/gemini.ts, not at the call sites: call sites may name a task (AskOptions.task) and nothing else.
 *
 * No imports: this file is the same in both repos (worker and website src/lib/ai/router.ts). Keep the two identical.
 */

export type Rung = 'key' | 'vertex' | 'vertex-priority' | 'gemini-api' | 'open'

/** The ladder, in the order rungs are tried */
export const LADDER: readonly Rung[] = ['key', 'vertex', 'vertex-priority', 'gemini-api', 'open']

/** Rungs that can be used at all. 'open' stays out until an open model is tested at parity for a task and wired
 *  (spec 015 6.1: no new vendor today) */
const ENABLED: ReadonlySet<Rung> = new Set<Rung>(['key', 'vertex', 'vertex-priority', 'gemini-api'])

export interface Route {
  /** The model for this task when the call names none (missing: the helper's default, as today) */
  model?: string
  /** The rungs this task may use (tried in LADDER order). A rung not listed is skipped for the task */
  rungs: Rung[]
}

const GEMINI_RUNGS: Rung[] = ['key', 'vertex', 'vertex-priority', 'gemini-api']

/**
 * Each task's route. Today every task takes the same Gemini rungs and the model its call names, so turning the
 * router on changes no request until a rung is busy. A task gets its own line here when it gets its own model or
 * an open model passes its parity test.
 */
export const ROUTES: Readonly<Record<string, Route>> = {
  default: { rungs: GEMINI_RUNGS },
  moments: { rungs: GEMINI_RUNGS },
  titles: { rungs: GEMINI_RUNGS },
  hooks: { rungs: GEMINI_RUNGS },
  broll: { rungs: GEMINI_RUNGS },
  emphasis: { rungs: GEMINI_RUNGS },
  proedit: { rungs: GEMINI_RUNGS },
}

type Env = Record<string, string | undefined>

/** AI_ROUTER=on (anything else, or unset: off) */
export function aiRouterOn(env: Env = process.env): boolean {
  return (env.AI_ROUTER ?? '').trim().toLowerCase() === 'on'
}

/** A task's route (an unknown or missing task: 'default') */
export function routeFor(task: string | undefined): Route {
  return (task && ROUTES[task]) || ROUTES.default
}

/** The rungs to try, in ladder order: marked for the task, configured here (`available`), and enabled */
export function rungsFor(route: Route, available: readonly Rung[]): Rung[] {
  return LADDER.filter(r => ENABLED.has(r) && route.rungs.includes(r) && available.includes(r))
}

export interface LadderRun<T> {
  route: Route
  /** Rungs configured here and usable now (lib/gemini.ts: from the env, a resting key left out) */
  available: readonly Rung[]
  /** Sends the request on one rung (the transport: lib/gemini.ts askKey / askGenerate) */
  send: (rung: Rung) => Promise<T>
  /** Whether this error steps to the next rung (busy, 5xx, a dropped connection); anything else is thrown at once */
  canStep: (e: unknown, rung: Rung) => boolean
  /** Walks of the whole ladder before giving up (default 3) */
  rounds?: number
  /** Wait between walks (default: setTimeout) */
  wait?: (ms: number) => Promise<void>
  /** How long to wait after walk `round` (default 2 s, 4 s, …: lib/gemini.ts passes its spread-out retryDelayMs) */
  delayMs?: (round: number) => number
  /** Told when every rung stayed busy for every walk: busy mode (lib/ai/limiter.ts markBusy) */
  onExhausted?: () => void
}

/** Runs one request down the ladder: the first answer wins; a step error tries the next rung */
export async function runLadder<T>(run: LadderRun<T>): Promise<T> {
  const rungs = rungsFor(run.route, run.available)
  if (!rungs.length) throw new Error('No AI model is configured for this task (AI_ROUTER: no usable rung)')
  const rounds = Math.max(1, Math.floor(run.rounds ?? 3))
  const wait = run.wait ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
  const delayMs = run.delayMs ?? ((round: number) => Math.min(30_000, 2000 * 2 ** (round - 1)))
  let last: unknown = null
  for (let round = 1; round <= rounds; round++) {
    for (const rung of rungs) {
      try {
        return await run.send(rung)
      } catch (e) {
        if (!run.canStep(e, rung)) throw e
        last = e
      }
    }
    if (round < rounds) await wait(delayMs(round))
  }
  try { run.onExhausted?.() } catch { /* a flag only: never fails the call */ }
  throw last
}
