import type { NextRequest } from 'next/server'
import { CONTRACT, ProStartBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { proEdits, startProEdit } from '@/modules/appApi/proEdit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const C = CONTRACT['pro-edit']

export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(C.GET, await proEdits(user.id))
  } catch (e) { return fail(e) }
}

/** Pressed twice: one edit */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req), b = await body(req, ProStartBody)
    return ok(C.POST, await once(req, user.id, 'pro-edit', () => startProEdit(user.id, b)))
  } catch (e) { return fail(e) }
}
