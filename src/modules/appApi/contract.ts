import { z } from 'zod'

/**
 * The Shortcut phone app's API contract (plan: SHORTCUT_APP_PLAN.md, section 1: "a stable API for the app").
 *
 * The app (Simba47/shortcut-app) only calls routes under /api/app/v1. Each route's answer has a schema here, and
 * contract.test.ts checks every route against it. The rules:
 *   - a route may ADD fields to its answer
 *   - a route may never REMOVE or RENAME a field, or change its type: that needs /api/app/v2
 *   - every route under src/app/api/app/v1 must have its schema here (the test fails otherwise)
 * So work on the website can't break the app by accident: it fails this repo's tests first.
 */

/** Every error the app API answers with */
export const AppError = z.object({
  error: z.string(),
  code: z.string().optional(),
})

export const Health = z.object({
  ok: z.literal(true),
  api: z.literal('app-v1'),
  /** Older app versions are asked to update (plan stage 10) */
  minAppVersion: z.string(),
  time: z.string(),
})

/** Route (as its folder under src/app/api/app/v1) → method → the answer's schema */
export const CONTRACT = {
  health: { GET: Health },
} as const satisfies Record<string, Record<string, z.ZodType>>

export type AppRoute = keyof typeof CONTRACT
