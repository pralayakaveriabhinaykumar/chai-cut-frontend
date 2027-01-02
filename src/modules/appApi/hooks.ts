import type { z } from 'zod'
import { anotherHook, getHooks, makeHook, restyleHook, type HooksState } from '@/server/services/hooks'
import type { HookBody } from './contract'
import { ID, mine, notFound } from './edit'

// The phone's Hook tool: the website's own service, for one's own clips (somebody else's reads as not there)
const shown = ({ hooks, ...s }: HooksState) => {
  if (!s.enabled) throw Object.assign(new Error('Hooks are not switched on yet.'), { status: 404, code: 'off' })
  return { ...s, hooks: hooks.map(({ created_at: _, ...h }) => h) }
}
export async function hooks(userId: string, clipId: string) {
  if (!ID.test(clipId)) throw notFound()
  await mine(userId, clipId)
  return shown(await getHooks(userId, clipId))
}
/** One press. `pay`: its price was on the button */
export async function askHook(userId: string, clipId: string, { do: what, ...b }: z.infer<typeof HookBody>) {
  if (!ID.test(clipId)) throw notFound()
  await mine(userId, clipId)
  await (what === 'make' ? makeHook : what === 'another' ? anotherHook : restyleHook)(userId, clipId, b)
}
