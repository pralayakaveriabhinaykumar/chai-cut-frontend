import { NextRequest } from 'next/server'
import { copyJob, here } from '@/server/dev/readyTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Change and make again → { job }: a new one with the same files and words */
export const POST = (_req: NextRequest, { params }: { params: Promise<{ job: string }> }) => here(async user => Response.json({ job: await copyJob(user, (await params).job) }))
