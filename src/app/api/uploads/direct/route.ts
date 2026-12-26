import { directUploadHandlers } from '@/server/services/directUploadsRoutes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A signed link to put a photo, song, logo or font straight into storage (spec 015 T073; 404 unless DIRECT_UPLOADS=on) */
export const POST = directUploadHandlers.sign
