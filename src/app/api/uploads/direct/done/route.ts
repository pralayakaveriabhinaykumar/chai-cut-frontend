import { directUploadHandlers } from '@/server/services/directUploadsRoutes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A direct upload is in storage: checked, then answered as its old route would (spec 015 T073; 404 unless DIRECT_UPLOADS=on) */
export const POST = directUploadHandlers.done
