import type { z } from 'zod'
import { DEVICE_READER } from '@/server/services/deviceReading'
import { askPlan, takeReading } from '@/server/services/subeditAsk'
import { startSubEdit, stopSubEdit, subEditReading, subEditStatus, type SubEditReading } from '@/server/services/subjects'
import type { SubEdit, SubEditBody } from './contract'
import { ID, mine, notFound } from './edit'

const own = async (userId: string, clipId: string) => { if (!ID.test(clipId)) throw notFound(); await mine(userId, clipId) }
type State = z.infer<typeof SubEdit>
type Job = Awaited<ReturnType<typeof subEditStatus>>

/** (where the reading is kept stays here) */
const answer = (r: SubEditReading, job: Job): State => ({ options: r.saved?.options ?? null, read: r.read, job })

export async function readSubEdit(userId: string, clipId: string): Promise<State> {
  await own(userId, clipId)
  const [r, job] = await Promise.all([subEditReading(userId, clipId), subEditStatus(userId, clipId)])
  return answer(r, job)
}

/**
 * Read on our server: the phone reads first, and asks for this by itself when it can't (Khusheel, 1 Jan 2027), so unlike the
 * website's device accounts it needs no three tries. Only read: the phone lays the plan, so nothing of its edit is written over.
 */
export async function readOnServer(userId: string, clipId: string, b: z.infer<typeof SubEditBody>): Promise<State> {
  await own(userId, clipId)
  const job = await startSubEdit(userId, clipId, { pay: b.pay, style: b.style, read_only: true })
  return answer(await subEditReading(userId, clipId), job)
}

export async function stopReading(userId: string, clipId: string): Promise<State> {
  await own(userId, clipId)
  await stopSubEdit(userId, clipId)
  return readSubEdit(userId, clipId)
}

export async function plan(userId: string, clipId: string, body: unknown) {
  await own(userId, clipId)
  return askPlan(userId, clipId, body)
}

export async function phoneReading(userId: string, clipId: string, req: Request) {
  await own(userId, clipId)
  const r = await takeReading(userId, clipId, req)
  return 'read' in r ? answer(r, await subEditStatus(userId, clipId)) : 'video' in r ? { ...r, reader: DEVICE_READER } : r
}
