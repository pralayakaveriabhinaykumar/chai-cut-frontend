// Runs once when a copy of the site starts (Next.js instrumentation).

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // The Gemini key's prepaid credits ran out: noted for the admin's Gemini credits page
  // (server/services/aiUsage.ts). Never stops the site from starting.
  try {
    const { onKeyCreditsEmpty } = await import('@/lib/gemini')
    const { keyCreditsEmptyRecorder } = await import('@/server/services/aiUsage')
    onKeyCreditsEmpty(keyCreditsEmptyRecorder('website'))
  } catch (e) {
    console.warn('[gemini] credits-empty watch not set up:', e instanceof Error ? e.message : e)
  }
  // Videos expire after their plan's days (plans v2, 2026-11-21): the hourly sweep that warns and deletes
  // (server/services/expiry.ts; VIDEO_EXPIRY, off on a computer unless set). Never stops the site from starting.
  try {
    const { startExpirySweep } = await import('@/server/services/expiry')
    const { deleteVideos } = await import('@/server/services/videos')
    const { sendExpiryEmail } = await import('@/modules/auth/mailer')
    const { canKeep } = await import('@/lib/expiry')
    startExpirySweep({
      remove: deleteVideos,
      notify: (to, videos) => sendExpiryEmail({ to: to.email, name: to.name, canKeep: canKeep(to.plan), videos }),
    })
  } catch (e) {
    console.warn('[expiry] sweep not set up:', e instanceof Error ? e.message : e)
  }
  // Accounts Shortcut's admin deleted (user, 2026-11-24): their subscription cancelled at once, and deleted for good
  // once their 30 days to restore them are over (server/services/accountDeletion.ts). Never stops the site from starting.
  try {
    const { startDeletionSweep } = await import('@/server/services/accountDeletion')
    const { purgeAccount } = await import('@/server/services/account')
    const { cancelRazorpaySubscription } = await import('@/lib/razorpay')
    startDeletionSweep({ cancel: id => cancelRazorpaySubscription(id, false), purge: purgeAccount })
  } catch (e) {
    console.warn('[account] deleted-accounts sweep not set up:', e instanceof Error ? e.message : e)
  }
  // Rows left about accounts, videos and clips that are gone (server/services/forget.ts)
  try {
    const { startForgetSweep } = await import('@/server/services/forget')
    startForgetSweep()
  } catch (e) {
    console.warn('[forget] sweep not set up:', e instanceof Error ? e.message : e)
  }
  // A subscription someone changed from, still to be stopped at Razorpay (server/services/billing.ts)
  try {
    const { startOwedSweep } = await import('@/server/services/billing')
    startOwedSweep()
  } catch (e) {
    console.warn('[billing] owed cancels: sweep not set up:', e instanceof Error ? e.message : e)
  }
  // Stored files whose rows are gone and that could not be deleted at once (server/services/fileDeletions.ts)
  try {
    const { startFileSweep } = await import('@/server/services/fileDeletions')
    startFileSweep()
  } catch (e) {
    console.warn('[files] sweep not set up:', e instanceof Error ? e.message : e)
  }
  // Pro edit: what was typed while a video was being made, sent when it is ready (server/services/proEditMore.ts, CHAT_MORE)
  try {
    const { startSaidSweep } = await import('@/server/services/proEditMore')
    startSaidSweep()
  } catch (e) {
    console.warn('[pro-edit] waiting messages: sweep not set up:', e instanceof Error ? e.message : e)
  }
  try {
    // The phone app's notifications: finished readings, Make my clips and exports (modules/appApi/push.ts)
    const { startPushSweep } = await import('@/modules/appApi/push')
    startPushSweep()
  } catch (e) {
    console.warn('[push] sweep not set up:', e instanceof Error ? e.message : e)
  }
}
