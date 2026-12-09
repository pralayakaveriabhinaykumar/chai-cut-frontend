import { redirect, notFound } from 'next/navigation'
import { requireUser } from '@/server/auth'
import { proEditOn } from '@/server/services/proEdit'
import { ProEditChat } from '../ProEditChat'

export const dynamic = 'force-dynamic'

// One Pro edit chat: the edit and the changes asked for after it
export default async function ProEditChatPage({ params }: { params: Promise<{ chatId: string }> }) {
  if (!proEditOn()) notFound()
  const user = await requireUser()
  if (!user) redirect('/login')
  const { chatId } = await params
  return <ProEditChat chatId={chatId} />
}
