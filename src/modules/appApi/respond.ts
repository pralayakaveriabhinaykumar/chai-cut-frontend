import { NextResponse } from 'next/server'
import type { z } from 'zod'

/**
 * The app API's answers. A route answers through ok(), which checks the answer against its contract schema while
 * tests run (so a route can't drift from the contract), and error() for failures, always { error, code }.
 */
export function ok<S extends z.ZodType>(schema: S, body: z.infer<S>, init?: ResponseInit) {
  if (process.env.NODE_ENV !== 'production') schema.parse(body)
  return NextResponse.json(body, init)
}

export function error(status: number, message: string, code?: string) {
  return NextResponse.json({ error: message, ...(code ? { code } : {}) }, { status })
}
