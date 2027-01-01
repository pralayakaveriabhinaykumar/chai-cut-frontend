import { NextResponse } from 'next/server'
import type { z } from 'zod'
import { logError } from '@/server/log'
import { noSell } from './noSell'

/**
 * The app API's answers. A route answers through ok(), which checks the answer against its contract schema outside
 * production (so a route can't drift from the contract), and fail() / error() for failures, always { error, code }.
 */
/** One person's own: no phone, proxy or CDN keeps it (it also holds signed links) */
const PRIVATE = { 'Cache-Control': 'private, no-store' }

export function ok<S extends z.ZodType>(schema: S, body: z.infer<S>, init?: ResponseInit) {
  if (process.env.NODE_ENV !== 'production') schema.parse(body)
  return NextResponse.json(body, { ...init, headers: { ...PRIVATE, ...init?.headers } })
}

export function error(status: number, message: string, code?: string, extra?: { credits?: number; reason?: string }) {
  // (nothing is sold in the app: a message from a shared website service loses its selling sentence)
  return NextResponse.json({ error: noSell(message), ...(code ? { code } : {}), ...(extra ?? {}) }, { status, headers: PRIVATE })
}

/**
 * Any thrown error as an app answer. Errors made to be read (a status below 500, or expose) keep their message and
 * code; anything else is a plain "Something went wrong" (database details never reach the app) and is logged.
 */
export function fail(err: unknown) {
  const e = err as { message?: string; status?: number; code?: string; expose?: boolean; credits?: unknown; reason?: unknown }
  const status = typeof e?.status === 'number' ? e.status : 500
  if (status >= 500 && !e.expose) {
    logError('app-api', err)
    return error(status, 'Something went wrong. Please try again.', 'server_error')
  }
  // (credits: what a step costs when the app must ask first, e.g. search_costs)
  return error(status, e.message ?? 'Something went wrong', typeof e.code === 'string' ? e.code : status === 404 ? 'not_found' : undefined,
    // (reason: why the phone was signed out)
    typeof e.credits === 'number' ? { credits: e.credits } : typeof e.reason === 'string' ? { reason: e.reason } : undefined)
}

/** The request's JSON body, checked against its schema: a 400 with the first problem when it doesn't fit */
export async function body<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const raw = await req.json().catch(() => undefined)
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    throw Object.assign(new Error(first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'Invalid request'), { status: 400, code: 'bad_request' })
  }
  return parsed.data
}
