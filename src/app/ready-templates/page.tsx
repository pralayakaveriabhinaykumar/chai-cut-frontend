import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireUser } from '@/server/auth'
import { listReadyTemplates, listVideos, readyTemplatesOn } from '@/server/dev/readyTemplates'
import { ReadyTemplates } from './ReadyTemplates'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Ready templates · Shortcut' }

// Ready templates (spec 014): only on a local dev server, for testing (server/dev/readyTemplates.ts)
export default async function ReadyTemplatesPage() {
  if (!readyTemplatesOn()) notFound()
  const { id } = await requireUser()
  return <ReadyTemplates templates={await listReadyTemplates()} mine={await listVideos(id)} />
}
