import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { z } from 'zod'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { devicesFor, endSessions, ensureDevicesSchema } from '@/modules/auth/devices'
import { brandClip, clipKit } from '@/server/services/brandApply'
import { listBrandKits } from '@/server/services/brandKits'
import { getUserPlan } from '@/server/services/quota'
import { clip } from './data'
import { forgetTokens } from './push'
import type { Device } from './contract'
import type { AppUser } from './guard'

// The app's account settings and the brand on a clip: the website's own services

/** "iPhone", "Chrome on Windows": a phone signs in with its own name, a browser with its user agent */
export function deviceName(agent: string | null): string {
  const a = agent?.trim() ?? ''
  if (!a) return 'A device'
  // (the app's own sign-in: its version, the kind of phone, the phone's name when it told one; tokens.ts issueSession)
  const app = /^ShortcutApp\/\S+ ?(ios|android)? ?(.*)$/.exec(a)
  if (app) return app[2].slice(0, 60) || (app[1] === 'ios' ? 'iPhone' : app[1] === 'android' ? 'Android phone' : 'A phone')
  if (!/^Mozilla\//.test(a)) return a.slice(0, 60)
  const on = /iPhone/.test(a) ? 'iPhone' : /iPad/.test(a) ? 'iPad' : /Android/.test(a) ? 'Android' : /Windows/.test(a) ? 'Windows' : /Mac OS X/.test(a) ? 'Mac' : /CrOS/.test(a) ? 'Chromebook' : /Linux/.test(a) ? 'Linux' : null
  const by = /Edg/.test(a) ? 'Edge' : /OPR\//.test(a) ? 'Opera' : /Firefox|FxiOS/.test(a) ? 'Firefox' : /Chrome|CriOS/.test(a) ? 'Chrome' : /Safari/.test(a) ? 'Safari' : 'Browser'
  return on ? `${by} on ${on}` : by
}

const live = (userId: string) => sql<{ id: string; user_agent: string | null; last_seen_at: Date }[]>`
  SELECT id, user_agent, last_seen_at FROM user_sessions WHERE user_id = ${userId} AND ended_at IS NULL ORDER BY last_seen_at DESC LIMIT 50`

export async function devices(user: AppUser): Promise<{ devices: z.infer<typeof Device>[]; most: number }> {
  await ensureDevicesSchema()
  const [rows, plan] = await Promise.all([live(user.id), getUserPlan(user.id)])
  return {
    devices: rows.map(r => ({ id: r.id, name: deviceName(r.user_agent), lastSeenAt: r.last_seen_at.toISOString(), current: r.id === user.sid }))
      .sort((x, y) => Number(y.current) - Number(x.current)),
    most: devicesFor(plan),
  }
}

export async function signOutOthers(user: AppUser): Promise<void> {
  await ensureDevicesSchema()
  const others = (await live(user.id)).filter(r => r.id !== user.sid)
  if (!others.length) return
  await endSessions(user.id, 'signed_out', user.sid, sql)
  // (no more notices of this account on them)
  for (const o of others) await forgetTokens({ sid: o.id }).catch(() => {})
}

/** The website's address for the photo needs its cookie: the phone gets a signed link */
export async function photoLink(userId: string): Promise<string | null> {
  const [u] = await sql<{ image: string | null }[]>`SELECT image FROM users WHERE id = ${userId}`
  if (!u?.image?.startsWith('avatars/')) return null
  return getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: u.image }), { expiresIn: 43_200 }).catch(() => null)
}

export async function clipBrand(userId: string, clipId: string) {
  await clip(userId, clipId)
  const [kit, { kits }] = await Promise.all([clipKit(userId, clipId), listBrandKits(userId)])
  return { kit, kits: kits.map(k => ({ id: k.id, name: k.name, isDefault: k.data.is_default === true, shared: !!k.shared_by })) }
}

export async function setClipBrand(userId: string, clipId: string, kitId: string | null): Promise<string | null> {
  const c = await clip(userId, clipId)
  if (c.status === 'rendering') throw Object.assign(new Error('This clip is exporting. Change its brand when it is done.'), { status: 409, code: 'busy' })
  return await brandClip(userId, clipId, kitId) ? kitId : null
}
