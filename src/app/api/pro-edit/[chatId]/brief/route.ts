import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { answerBrief } from '@/server/services/proEditChat'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The brief answered: { choices: { <question>: <position> }, fixes: [{ shot, field, value }], names: { <person>: name } }.
// Nothing in it: "Go with your plan". The edit starts now
export async function POST(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  try {
    return NextResponse.json(await answerBrief(user.id, chatId, await req.json().catch(() => null)))
  } catch (err: unknown) {
    return apiError(err)
  }
}
