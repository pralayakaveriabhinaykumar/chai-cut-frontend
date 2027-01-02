import { redirect, notFound } from 'next/navigation'
import { requireUser } from '@/server/auth'
import { mayProEdit } from '@/server/services/proEditAccess'
import { ProEditChat } from './ProEditChat'

export const dynamic = 'force-dynamic'

// Pro edit, a new chat (only for who has it: services/proEditAccess.ts): ?video=<id> comes with that video attached
export default async function ProEditHome({ searchParams }: { searchParams: Promise<{ video?: string }> }) {
  const user = await requireUser()
  if (!user) redirect('/login')
  if (!await mayProEdit(user.id)) notFound()
  const { video } = await searchParams
  return <ProEditChat chatId={null} preselect={typeof video === 'string' && /^[0-9a-f-]{36}$/i.test(video) ? video : null} />
}
