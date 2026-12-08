import { redirect, notFound } from 'next/navigation'
import { requireUser } from '@/server/auth'
import sql from '@/lib/db'
import { proEditOn } from '@/server/services/proEdit'
import { ProEditShell } from './ProEditShell'

export const dynamic = 'force-dynamic'

// Pro edit of one video (only where PRO_EDIT=on): a prompt, the progress, the finished edit
export default async function ProEditPage({ params }: { params: Promise<{ videoId: string }> }) {
  if (!proEditOn()) notFound()
  const { videoId } = await params
  const user = await requireUser()
  if (!user) redirect('/login')
  const [video] = await sql`SELECT id, user_id, title, status, duration_ms FROM videos WHERE id = ${videoId}`
  if (!video || video.user_id !== user.id) notFound()
  return <ProEditShell videoId={videoId} title={(video.title as string | null) ?? 'Your video'} durationMs={(video.duration_ms as number | null) ?? null} />
}
