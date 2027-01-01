import { getToken } from 'next-auth/jwt'
import type { NextRequest } from 'next/server'
import { secrets } from './secrets'

/** This device's sign-in id (modules/auth/devices.ts), from its cookie: the page never sees it, so the session doesn't carry it */
export async function sessionId(req: NextRequest): Promise<string | undefined> {
  // (behind Railway the site sees itself as http, so the cookie's own name says which one it is)
  const secureCookie = req.cookies.getAll().some(c => c.name.startsWith('__Secure-authjs.session-token'))
  const token = await getToken({ req, secret: secrets(), secureCookie })
  return token?.sid as string | undefined
}
