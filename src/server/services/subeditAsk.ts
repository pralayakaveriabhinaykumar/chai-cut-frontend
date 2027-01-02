// What a page or the phone app asks about Sub-edit, answered in one place (api/clips/[clipId]/subedit/*, api/app/v1/clips/[clipId]/subedit/*)
import { keepDeviceReading, maySend, mayRead, noteTry } from './deviceReading'
import { cleanOptions, cutawayAt, mayPlan, planClip, readWorkerBody } from './subeditPlan'
import { subEditCast, subEditReading } from './subjects'
import type { ManualCutaway } from '@/server/subedit/types'
import type { PlanResult } from '@/lib/subeditPlan'

/** The most choices planned in one request (the panel asks ahead for a few likely ones) */
const MAX_PLANS = 6
const no = (status: number, message: string, code?: string) => Object.assign(new Error(message), { status, expose: true, ...(code ? { code } : {}) })

/** The clip planned from its reading with these choices, or (`tap`) a click on someone as a cutaway to them */
export async function askPlan(userId: string, clipId: string, raw: unknown): Promise<{ plans: PlanResult[] } | { cutaway: ManualCutaway | null }> {
  const body = raw as { range?: unknown; options?: unknown; tap?: unknown } | null
  const list = Array.isArray(body?.options) ? body.options : null
  if (!list || !list.length || list.length > MAX_PLANS) throw no(400, 'Choose what to plan.')
  const options = list.map(cleanOptions)
  if (options.some(o => !o)) throw no(400, 'Those Sub-edit choices aren’t valid.')
  const range = body?.range
  if (!Array.isArray(range) || range.length !== 2 || !range.every(v => typeof v === 'number' && Number.isFinite(v)) || range[1] <= range[0]) throw no(400, 'The clip’s stretch is missing.')
  if (!await mayPlan(userId, options.length)) throw no(429, 'Too many changes at once. Wait a moment and try again.')

  const { cast } = await subEditCast(userId, clipId)
  if (!cast) throw no(409, 'This clip has no Sub-edit reading. Sub-edit it first.', 'no_reading')
  // (the plan must line up with the reading: the editor says so before asking, this keeps it so)
  if (range[0] < cast.startMs - 100 || range[1] > cast.endMs + 100) throw no(409, 'The clip’s start or end moved since it was read. Read the clip again to plan the new part too.', 'moved')

  if (body?.tap !== undefined) {
    const tap = body.tap as { person?: unknown; atMs?: unknown } | null
    const person = tap?.person, atMs = tap?.atMs
    if (typeof person !== 'number' || !Number.isInteger(person) || typeof atMs !== 'number' || !Number.isFinite(atMs)) throw no(400, 'Click someone to cut to.')
    return { cutaway: cutawayAt(cast, options[0]!, atMs, person) }
  }
  return { plans: options.map(o => planClip(cast, o!, [range[0], range[1]])) }
}

/**
 * A reading made on the person's device (gzip allowed; at most 64 MB once unpacked): asked about first (`check`), sent
 * (`cast`), or how a try ended (`cant`, `failed`, `stopped`). A refused reading says how many tries haven't worked.
 */
export async function takeReading(userId: string, clipId: string, req: Request) {
  if (!await maySend(userId)) throw no(429, 'Too many readings at once. Wait a few minutes and try again.')
  const body = readWorkerBody(Buffer.from(await req.arrayBuffer()), req.headers.get('content-encoding')) as
    { check?: unknown; cast?: unknown; pay?: unknown; tryId?: unknown; cant?: unknown; failed?: unknown; stopped?: unknown; reason?: unknown } | null
  if (!body || typeof body !== 'object') throw no(400, 'The reading couldn’t be read.')
  if (body.check === true) return mayRead(userId, clipId, body.pay)
  if (body.cant !== undefined || body.failed !== undefined || body.stopped !== undefined) return noteTry(userId, clipId, body)
  if (!body.cast) throw no(400, 'No reading was sent.')
  try {
    await keepDeviceReading(userId, clipId, body.cast, body.pay, undefined, { tryId: body.tryId })
  } catch (err) {
    // (refused: a try that didn't work — the page is told how many, to offer the backup reader after 3)
    if ((err as { code?: string })?.code === 'reading_refused') Object.assign(err as object, { state: await noteTry(userId, clipId, {}).catch(() => ({ tries: 0, backup: false })) })
    throw err
  }
  return subEditReading(userId, clipId)
}
