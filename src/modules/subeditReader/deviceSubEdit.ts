/**
 * Sub-edit's reading of one clip on this device, for the editor's Sub-edit panel and the clip board's Sub-edit
 * button alike: is this device able to, may it (the price), read it here, send the reading. The reader runs on the
 * person's device only; after 3 tries of the clip that didn't work (the server counts them: deviceReading.ts), the
 * person is asked "Use the backup reader?" and, if they choose it, the server reads the clip instead (the caller
 * starts that: outcome 'backup').
 */
import { askConfirm } from '@/components/notices/store'
import { CANT_READ_MESSAGE, cantRead } from './probe'
import { DeviceReadError, readOnDevice, sendReading, type ReaderSetup, type ReadProgress } from './client'

/** The editing copy's codec (H.264 High, as the server makes it): what the device must decode */
export const COPY_CODEC = 'avc1.640028'

export type DeviceOutcome =
  /** Read here, checked and kept: the server's answer (the panel: the reading's summary; frame: the Sub-edit's status) */
  | { kind: 'kept'; answer: unknown }
  /** The person stopped it */
  | { kind: 'stopped' }
  /** The person didn't agree to the price */
  | { kind: 'declined' }
  /** The person chose the backup reader: the caller starts the server's reading (subjects/auto) */
  | { kind: 'backup' }
  /** It didn't work: what to tell the person (cant: this device can't read at all — a note, not a failed job) */
  | { kind: 'failed'; message: string; cant?: boolean }

export type DeviceProgress = ReadProgress | { stage: 'sending'; fraction: 1 }

export interface DeviceSubEditOptions {
  clipId: string
  setup: ReaderSetup
  pay?: boolean
  /** The clip board's Sub-edit: the worker frames the clip from this reading */
  frame?: boolean
  signal?: AbortSignal
  /** Asked when the reading costs credits (the 402 subjects_cost question's text): true to go on */
  askPay: (body: string) => Promise<boolean>
  /** The reading itself starts here (checks done) */
  onReading?: () => void
  onProgress?: (p: DeviceProgress) => void
}

interface TryState { tries?: number; backup?: boolean }

const FAILED = 'Sub-edit didn’t work this time. Try again.'

async function post(clipId: string, body: unknown): Promise<Response> {
  return fetch(`/api/clips/${clipId}/subedit/reading`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

async function note(clipId: string, body: unknown): Promise<TryState> {
  try { return await (await post(clipId, body)).json() as TryState } catch { return {} }
}

/** "Use the backup reader?" — `again`: the device may still try (offered as the other button) */
async function chooseBackup(again: boolean): Promise<boolean> {
  return askConfirm({
    title: 'Use the backup reader?',
    body: 'Reading this clip on your device didn’t work 3 times. Our server can read it instead, for the same credits.',
    confirmLabel: 'Use the backup reader',
    cancelLabel: again ? 'Try on this device' : 'Not now',
    tone: 'warning',
  })
}

export async function deviceSubEdit(o: DeviceSubEditOptions): Promise<DeviceOutcome> {
  // A device that can't read at all (a phone, an old browser, data saver): a try that didn't work
  const why = await cantRead(COPY_CODEC, 1920, 1080)
  if (why) {
    const state = await note(o.clipId, { cant: why })
    if (state.backup && await chooseBackup(false)) return { kind: 'backup' }
    return { kind: 'failed', message: CANT_READ_MESSAGE[why], cant: true }
  }
  let ask: Response
  try { ask = await post(o.clipId, { check: true, pay: !!o.pay }) } catch { return { kind: 'failed', message: 'Sub-edit could not start. Check the connection and try again.' } }
  const d = await ask.json().catch(() => ({})) as { error?: string; code?: string; credits?: number; startMs: number; endMs: number; video?: { url: string; size: number } | null; tryId?: string | null } & TryState
  if (ask.status === 402 && d.code === 'subjects_cost') {
    if (!(await o.askPay(d.error ?? ''))) return { kind: 'declined' }
    return deviceSubEdit({ ...o, pay: true })
  }
  if (!ask.ok || !d.video) return { kind: 'failed', message: d.error ?? 'This clip’s video isn’t ready to read yet. Try again in a minute.' }
  const tryId = d.tryId ?? null
  // 3 tries already didn't work: the backup reader is offered first (or this device tries again)
  if (d.backup && await chooseBackup(true)) {
    await note(o.clipId, { stopped: tryId })
    return { kind: 'backup' }
  }
  o.onReading?.()
  let cast: unknown
  try {
    cast = (await readOnDevice(o.setup, { url: d.video.url, size: d.video.size }, d.startMs, d.endMs, o.onProgress, o.signal)).cast
  } catch (e) {
    if (e instanceof DeviceReadError && e.cancelled) {
      await note(o.clipId, { stopped: tryId })
      return { kind: 'stopped' }
    }
    const state = await note(o.clipId, { failed: tryId, reason: e instanceof Error ? e.message : String(e) })
    if (state.backup && await chooseBackup(false)) return { kind: 'backup' }
    return { kind: 'failed', message: FAILED }
  }
  o.onProgress?.({ stage: 'sending', fraction: 1 })
  let res: Response
  try { res = await sendReading(o.clipId, cast, !!o.pay || d.credits === 0, { tryId, frame: !!o.frame }) } catch {
    const state = await note(o.clipId, { failed: tryId, reason: 'could not send the reading' })
    if (state.backup && await chooseBackup(false)) return { kind: 'backup' }
    return { kind: 'failed', message: 'The reading couldn’t be sent. Check the connection and try again.' }
  }
  const got = await res.json().catch(() => ({})) as { error?: string; code?: string } & TryState
  if (!res.ok) {
    if (got.code === 'reading_refused' && got.backup && await chooseBackup(false)) return { kind: 'backup' }
    return { kind: 'failed', message: got.error && /people|reading/i.test(got.error) ? got.error : FAILED }
  }
  return { kind: 'kept', answer: got }
}
