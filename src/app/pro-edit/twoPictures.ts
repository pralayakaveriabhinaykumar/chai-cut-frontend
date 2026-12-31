import type { ChatBrief } from '@/server/services/proEditChat'

/** Its two pictures are there; without them nobody could choose, and the reel is made as it is planned */
export const canShow = (q: ChatBrief['questions'][number]) => q.choices.filter(c => c.photo).length === 2 && q.choices.every(c => !c.photo || c.url)
