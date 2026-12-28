import { auth } from '@/auth'
import { makeDirectUploadHandlers } from './directUploads'
import { r2UploadStore } from './directUploadsR2'
import { pictureColours } from './brandStyle'

/** The handlers behind /api/uploads/direct and /api/uploads/direct/done (DIRECT_UPLOADS=on to use) */
export const directUploadHandlers = makeDirectUploadHandlers({
  enabled: () => process.env.DIRECT_UPLOADS === 'on',
  userId: async () => {
    const session = await auth()
    return session?.replaced ? null : (session?.user?.id ?? null)
  },
  store: () => r2UploadStore,
  colours: pictureColours,
})
