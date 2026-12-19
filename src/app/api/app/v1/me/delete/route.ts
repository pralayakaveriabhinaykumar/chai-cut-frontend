import type { NextRequest } from 'next/server'
import { CONTRACT, DeleteBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { deleteAccount } from '@/server/services/account'
import { sendMail, siteBase } from '@/modules/auth/mailer'
import { accountClosedEmail } from '@/lib/accountEmails'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Delete my account (App Store rule 5.1.1, Google Play's account deletion rule): the same as the website's Delete
 * account — everything deleted for good, the password asked first when the account has one, then the
 * "your account is deleted" email. The app also asks the person to type DELETE.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, DeleteBody)
    const gone = await deleteAccount(user.id, b.password)
    await sendMail(gone.email, accountClosedEmail({ name: gone.name, email: gone.email, deletedAt: new Date(), base: siteBase() }))
      .catch(e => console.error('[app-api] the account-deleted email could not be sent:', e instanceof Error ? e.message : e))
    return ok(CONTRACT['me/delete'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
