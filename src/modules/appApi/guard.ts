import type { NextRequest } from 'next/server'
import { endReason, isCurrentSession } from '@/modules/auth/devices'
import { accountLock } from '@/server/services/accountDeletion'
import { renewalArrived, TokenError, verifyAccess } from './tokens'
import { limits } from '@/server/limits'

/** The signed-in account behind an app request */
export interface AppUser { id: string; sid: string }

/** Why a request has no account: the app refreshes on token_expired and goes to sign-in on the rest */
export class AppAuthError extends Error {
  status = 401
  constructor(public code: 'token_missing' | 'token_expired' | 'token_invalid' | 'signed_out' | 'account_deleted' | 'account_blocked', message?: string, public reason?: string) {
    super(message ?? 'Please sign in again')
  }
}

/** Calls one phone (one sign-in; a plan allows a few) may make in a minute. The store app's screens make up to 70 at their
 *  busiest: still let through at half the number, when Redis is down */
const CALLS = { max: 180, windowMs: 60_000 }

/** The bearer token of a request ("Authorization: Bearer …"), if any */
export function bearer(req: Pick<NextRequest, 'headers'>): string | null {
  const h = req.headers.get('authorization') ?? ''
  const m = /^Bearer\s+(\S+)$/i.exec(h)
  return m ? m[1] : null
}

/**
 * Every app route but sign-in starts here. Checks, in order: a token, signed by us and not expired; its sign-in still
 * counts (not pushed out by the device limit, not signed out, not signed out everywhere by the admin); the account
 * isn't deleted or blocked. Past CALLS in a minute: 429, before the database is asked anything.
 */
export async function requireAppUser(req: Pick<NextRequest, 'headers'>): Promise<AppUser> {
  const token = bearer(req)
  if (!token) throw new AppAuthError('token_missing')
  let claims
  try { claims = await verifyAccess(token) } catch (e) { throw new AppAuthError(e instanceof TokenError ? e.code : 'token_invalid') }
  if (!await limits.allow('app', claims.sid, CALLS)) {
    throw Object.assign(new Error('That was a lot at once. Wait a minute and try again.'), { status: 429, code: 'too_many' })
  }
  if (!(await isCurrentSession(claims.userId, claims.sid))) throw new AppAuthError('signed_out', 'You were signed out on this phone', await endReason(claims.sid))
  await renewalArrived(claims)
  const lock = await accountLock({ id: claims.userId })
  // (isCurrentSession keeps a yes for a moment, also just after the account was deleted)
  if (lock.state === 'gone') throw new AppAuthError('signed_out', 'You were signed out on this phone')
  if (lock.state === 'deleted') throw new AppAuthError('account_deleted', 'This account was deleted')
  if (lock.state === 'blocked') throw new AppAuthError('account_blocked', 'This account is blocked')
  return { id: claims.userId, sid: claims.sid }
}
