import type { z } from 'zod'
import { getCleanSound, goToCleanSound, measureCleanSound, startCleanSound, stopCleanSound } from '@/server/services/cleanSound'
import { getSilences, scanSilences } from '@/server/services/silences'
import type { CleanSoundBody, CleanSoundGoBody, SilencesBody } from './contract'
import { ID, mine, notFound } from './edit'

// The phone's Clean up and Clean sound: the website's own services, for one's own clips (somebody else's reads as not there)
const own = async (userId: string, clipId: string) => { if (!ID.test(clipId)) throw notFound(); await mine(userId, clipId) }

export async function silences(userId: string, clipId: string, look?: z.infer<typeof SilencesBody>) {
  await own(userId, clipId)
  return look ? scanSilences(userId, clipId, look) : getSilences(userId, clipId)
}
export async function cleanSound(userId: string, clipId: string) {
  await own(userId, clipId)
  return getCleanSound(userId, clipId)
}
export async function doCleanSound(userId: string, clipId: string, b: z.infer<typeof CleanSoundBody>) {
  await own(userId, clipId)
  await (b.measure ? measureCleanSound : startCleanSound)(userId, clipId, b)
}
export async function goCleanSound(userId: string, clipId: string, to: z.infer<typeof CleanSoundGoBody>) {
  await own(userId, clipId)
  return goToCleanSound(userId, clipId, to)
}
export async function endCleanSound(userId: string, clipId: string) {
  await own(userId, clipId)
  return stopCleanSound(userId, clipId)
}
