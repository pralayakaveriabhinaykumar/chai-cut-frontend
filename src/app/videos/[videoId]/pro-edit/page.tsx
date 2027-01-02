import { requireUser } from '@/server/auth'
import { redirect, notFound } from 'next/navigation'
import { mayProEdit } from '@/server/services/proEditAccess'

export const dynamic = 'force-dynamic'

// (Pro edit is a chat now: /pro-edit, with this video attached)
export default async function ProEditPage({ params }: { params: Promise<{ videoId: string }> }) {
  const user = await requireUser()
  if (!await mayProEdit(user.id)) notFound()
  const { videoId } = await params
  redirect(`/pro-edit?video=${encodeURIComponent(videoId)}`)
}
