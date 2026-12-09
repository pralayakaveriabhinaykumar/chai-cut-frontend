import { redirect, notFound } from 'next/navigation'
import { proEditOn } from '@/server/services/proEdit'

export const dynamic = 'force-dynamic'

// (Pro edit is a chat now: /pro-edit, with this video attached)
export default async function ProEditPage({ params }: { params: Promise<{ videoId: string }> }) {
  if (!proEditOn()) notFound()
  const { videoId } = await params
  redirect(`/pro-edit?video=${encodeURIComponent(videoId)}`)
}
