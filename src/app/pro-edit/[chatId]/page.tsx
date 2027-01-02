import { redirect, notFound } from 'next/navigation'
import { requireUser } from '@/server/auth'
import { mayProEdit } from '@/server/services/proEditAccess'
import { ProEditChat } from '../ProEditChat'

export const dynamic = 'force-dynamic'

// One Pro edit chat: the edit and the changes asked for after it
export default async function ProEditChatPage({ params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) redirect('/login')
  if (!await mayProEdit(user.id)) notFound()
  const { chatId } = await params
  return <ProEditChat chatId={chatId} />
}
