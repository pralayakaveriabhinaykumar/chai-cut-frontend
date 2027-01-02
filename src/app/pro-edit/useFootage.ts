import { useState } from 'react'
import { isVoiceFile } from '@/lib/shared/constants'
import { chosenFootage, tooMuchFootage, type Footage } from '@/lib/footageLimit'
import { readDurationMs } from '@/modules/upload/useVideoUpload'

/** PRO_EDIT_MAX_MINUTES: the clips of a new edit that are too much, said as soon as they are chosen: a picked file is measured here, before it is up */
export function useFootage(most: number | null, attached: string[], videos: { id: string; duration_ms: number | null; sound?: boolean }[], /** Still on its way up, or waiting to go */ going: (file: File) => boolean) {
  const [picked, setPicked] = useState<(Footage & { file: File })[]>([])
  return {
    says: tooMuchFootage(chosenFootage(attached, videos, picked.filter(p => going(p.file))), most),
    measure: async (files: File[]) => {
      if (most) for (const file of files) {
        const ms = await readDurationMs(file)
        // (not a length: a recording whose header has none)
        if (ms && Number.isFinite(ms)) setPicked(p => [...p, { file, ms, sound: isVoiceFile(file.name, file.type) }])
      }
    },
  }
}
