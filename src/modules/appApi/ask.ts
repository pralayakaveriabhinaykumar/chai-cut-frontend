import type { z } from 'zod'
import { askAiUnits } from '@/lib/aiLimits'
import { askPriceWords } from '@/lib/askPrice'
import { creditsMode } from '@/lib/credits'
import { askAiPrice } from '@/server/services/aiUsage'
import { getVideoSuggestionsByCriteria } from '@/server/services/videos'
import { video } from './data'
import type { AskPrice, Moment } from './contract'

// Ask AI in the app: the website's own search (services/videos.ts), with its limits, price and refunds

export async function askPrice(userId: string, videoId: string): Promise<z.infer<typeof AskPrice>> {
  const v = await video(userId, videoId)
  const units = askAiUnits(v.durationMs ?? 0)
  const credits = await askAiPrice(userId, units)
  const { balance } = await import('@/server/services/credits')
  return { credits, balance: creditsMode() === 'on' ? (await balance(userId)).balance : null, length: credits ? askPriceWords(v.durationMs, units, credits).popup : '' }
}

export async function ask(userId: string, videoId: string, query: string, pay: boolean): Promise<z.infer<typeof Moment>[]> {
  await video(userId, videoId)
  const { suggestions } = await getVideoSuggestionsByCriteria(userId, videoId, query, { pay })
  return suggestions.map(s => ({ id: s.id, title: s.title, startMs: Math.round(s.start_ms), endMs: Math.round(s.end_ms), summary: s.summary, reason: s.reason ?? null, score: s.score ?? null }))
}
