import sql from '@/lib/db'

/**
 * Turning a feature off without a deploy or a new app (plan task 2.13). A row in `switches` with off = true stops it on
 * the website and in the app, within CACHE_MS on every copy of the server; off = false, or no row, is on. `app_versions`:
 * the oldest app version that still works, for each kind of phone. Changed in the database, e.g.
 *   INSERT INTO switches (name, off) VALUES ('make_clips', true) ON CONFLICT (name) DO UPDATE SET off = EXCLUDED.off;
 * The database not answering never turns anything off: the last rows read are kept, at first everything is on.
 * Thumbnails can be off from the start too: THUMBNAILS=off (a restart), whatever the table says.
 */
export const SWITCHES = {
  upload: 'Uploading', link_import: 'Importing from a link', make_clips: 'Make my clips', export: 'Exporting',
  captions: 'Making captions', subedit: 'Sub-edit', pro_edit: 'Pro edit', make_hook: 'Making hooks', brolls: 'Finding B-roll', ask_ai: 'Ask AI', thumbnail: 'Thumbnail',
} as const
export type SwitchName = keyof typeof SWITCHES
/** What the user reads when a row has no message of its own */
export const words = (name: SwitchName) => `${SWITCHES[name]} is off for a little while. Please try again later.`

export const CACHE_MS = 15_000
const READ_TIMEOUT_MS = 2_000

interface State { off: Partial<Record<SwitchName, string>>; versions: Record<string, { min: string; url: string | null }> }
let kept: { v: State; at: number } = { v: { off: {}, versions: {} }, at: 0 }
let loading: Promise<State> | null = null
let schema: Promise<unknown> | null = null
/** The read under way: one at a time, also when it is given up waiting for (each would hold one of the few connections) */
let reading: Promise<State> | null = null

async function read(): Promise<State> {
  schema ??= sql.unsafe(`
    CREATE TABLE IF NOT EXISTS switches (name TEXT PRIMARY KEY, off BOOLEAN NOT NULL DEFAULT false, message TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS app_versions (platform TEXT PRIMARY KEY, min_version TEXT NOT NULL, update_url TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`)
    .catch(e => { schema = null; throw e })
  await schema
  const [rows, versions] = await Promise.all([
    sql<{ name: string; message: string | null }[]>`SELECT name, message FROM switches WHERE off`,
    sql<{ platform: string; min_version: string; update_url: string | null }[]>`SELECT platform, min_version, update_url FROM app_versions`,
  ])
  const off: State['off'] = {}
  for (const r of rows) if (r.name in SWITCHES) off[r.name as SwitchName] = r.message?.trim() || words(r.name as SwitchName)
  return { off, versions: Object.fromEntries(versions.map(v => [v.platform, { min: v.min_version, url: v.update_url }])) }
}

/** What is off now: the table's rows, and THUMBNAILS=off */
export async function switches(): Promise<State> {
  const s = await rows()
  if ((process.env.THUMBNAILS ?? '').trim().toLowerCase() !== 'off') return s
  return { ...s, off: { thumbnail: words('thumbnail'), ...s.off } }
}
/** Whether the Thumbnail buttons are shown (services/thumbnails.ts refuses by itself) */
export const thumbnailsOn = async () => !(await switches()).off.thumbnail

async function rows(): Promise<State> {
  if (Date.now() - kept.at < CACHE_MS) return kept.v
  loading ??= (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      reading ??= read().finally(() => { reading = null })
      kept = { at: 0, v: await Promise.race([reading, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('timed out')), READ_TIMEOUT_MS) })]) }
    } catch (e) {
      console.warn('[switches] not read, kept as they were:', e instanceof Error ? e.message : e)
    } finally {
      clearTimeout(timer)
      loading = null
    }
    // (also after a failure: a database in trouble is not asked again by every request)
    kept.at = Date.now()
    return kept.v
  })()
  return loading
}

/** Before the work starts, or is charged: throws (503, code 'off', words to show) when it is turned off */
export async function mustBeOn(name: SwitchName): Promise<void> {
  const message = (await switches()).off[name]
  if (message) throw Object.assign(new Error(message), { status: 503, code: 'off', expose: true })
}

/** (tests) read again next time */
export function forgetSwitches(): void { kept = { v: { off: {}, versions: {} }, at: 0 } }
