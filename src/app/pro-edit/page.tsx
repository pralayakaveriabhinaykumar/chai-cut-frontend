import { redirect, notFound } from 'next/navigation'
import { requireUser } from '@/server/auth'
import { proEditOn } from '@/server/services/proEdit'
import { ProEditChat } from './ProEditChat'

export const dynamic = 'force-dynamic'

// Pro edit, a new chat (only where PRO_EDIT=on): ?video=<id> comes with that video attached
export default async function ProEditHome({ searchParams }: { searchParams: Promise<{ video?: string }> }) {
  if (!proEditOn()) notFound()
  const user = await requireUser()
  if (!user) redirect('/login')
  const { video } = await searchParams
  return <ProEditChat chatId={null} preselect={typeof video === 'string' && /^[0-9a-f-]{36}$/i.test(video) ? video : null} />
}
