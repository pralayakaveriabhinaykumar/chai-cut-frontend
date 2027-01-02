import { logError } from '@/server/log'
import sql from '@/lib/db'
import { ensureBillingSchema } from '@/server/services/billingSchema'
import { recordPayment, recordCheckoutPayment } from '@/server/services/invoices'
import { PLANS } from '@/lib/plans'
import { carryTrialCredits, ensureCreditsSchema, grantPlanCredits } from '@/server/services/credits'
import { TRIAL_DAYS } from '@/lib/credits'
import { givenPlan, higherPlan } from '@/server/services/givenPlan'
import { freeStartPlan } from '@/server/services/freeStart'
import {
  PAID_PLAN_KEYS, type PaidPlanKey, type SubscriptionChange, razorpayMode,
  createRazorpayPlan, createRazorpaySubscription, cancelRazorpaySubscription, fetchRazorpayPayment, fetchRazorpaySubscription,
} from '@/lib/razorpay'
import { chooseCurrency, formatMoney, isCurrency, planPriceMinor, type Currency } from '@/lib/currency'

/** A renewal's webhook can arrive a little after the paid month ends: access is not cut in that gap */
const GRACE_MS = 2 * 24 * 3600 * 1000

function paidPlan(plan: unknown): PaidPlanKey {
  if (!(PAID_PLAN_KEYS as readonly string[]).includes(plan as string)) {
    throw Object.assign(new Error('Invalid plan'), { status: 400, expose: true })
  }
  return plan as PaidPlanKey
}

/**
 * Razorpay's plan for one of ours at today's price in `currency`: made on first use, then reused for the same
 * keys. With dummy keys (the fake Razorpay forgets everything on a restart) nothing is cached.
 */
async function razorpayPlanId(plan: PaidPlanKey, currency: Currency, amount: number): Promise<string> {
  const make = () => createRazorpayPlan(`Shortcut ${PLANS[plan].name}${currency === 'INR' ? '' : ` (${currency})`}`, amount, currency)
  if (razorpayMode() === 'mock') return (await make()).id
  const keyId = process.env.RAZORPAY_KEY_ID ?? ''
  const find = () => sql<{ razorpay_plan_id: string }[]>`
    SELECT razorpay_plan_id FROM billing_plans WHERE plan = ${plan} AND amount_paise = ${amount} AND key_id = ${keyId} AND currency = ${currency}`
  const [have] = await find()
  if (have) return have.razorpay_plan_id
  const made = await make()
  await sql`INSERT INTO billing_plans (plan, amount_paise, razorpay_plan_id, key_id, currency) VALUES (${plan}, ${amount}, ${made.id}, ${keyId}, ${currency}) ON CONFLICT DO NOTHING`
  const [row] = await find()
  return row.razorpay_plan_id
}

/**
 * The currency an account pays in once it has paid: its latest payment's (rupees or dollars). Null before the
 * first payment, when the page's choice is used (currency.ts chooseCurrency). Keeps an account from paying for
 * the same plan in the cheaper currency later.
 */
export async function accountCurrency(userId: string): Promise<Currency | null> {
  await ensureBillingSchema()
  const [row] = await sql<{ currency: string }[]>`SELECT currency FROM payments WHERE user_id = ${userId} ORDER BY paid_at DESC LIMIT 1`
  return row && isCurrency(row.currency) ? row.currency : null
}

/**
 * Starts checkout: a subscription at Razorpay, recorded as 'created'. The plan is not on until it is paid.
 * `askedCurrency`: what the pricing page showed ('INR' or 'USD'); an account that has paid keeps its own.
 */
export async function startSubscription(userId: string, planKey: unknown, askedCurrency?: unknown) {
  const plan = paidPlan(planKey)
  // A plan no longer sold (Agency since 2026-11-21) can't be started; whoever already pays for it keeps it
  if (!PLANS[plan].sold) throw Object.assign(new Error(`The ${PLANS[plan].name} plan is no longer offered. Choose Pro instead.`), { status: 400, expose: true })
  await ensureBillingSchema()
  const currency = chooseCurrency(await accountCurrency(userId), askedCurrency)
  const amount = planPriceMinor(plan, currency)
  if (amount === null) throw Object.assign(new Error(`The ${PLANS[plan].name} plan is not offered in ${currency}.`), { status: 400, expose: true })
  const planId = await razorpayPlanId(plan, currency, amount)
  const sub = await createRazorpaySubscription(planId, { user_id: userId, plan, currency })
  await sql`INSERT INTO subscriptions (user_id, plan, status, razorpay_subscription_id) VALUES (${userId}, ${plan}, 'created', ${sub.id})`
  return { subscriptionId: sub.id, plan, planName: PLANS[plan].name, amountPaise: amount, currency, priceLabel: formatMoney(amount, currency) }
}

/** Turns a plan on (after a payment or an activation/charge event), and ends the user's other subscriptions */
export async function activate(c: Extract<SubscriptionChange, { kind: 'active' }>, eventId?: { id: string; type: string }, paymentId?: string): Promise<boolean> {
  await ensureBillingSchema()
  // (its account was deleted, and this one was paid or charged all the same. Not stopped: an error, so Razorpay tells us again.
  //  Only ours: one nobody here knows may be another copy of the site's)
  if ((await sql`SELECT 1 FROM billing_gone WHERE razorpay_subscription_id = ${c.subscriptionId}`).length) {
    await stopNow(c.subscriptionId)
    logError(`billing: ${c.subscriptionId} was paid after its account was deleted; stopped, to be refunded`, c.payment?.id ?? '')
    return false
  }
  const expiresAt = c.expiresAt ?? new Date(Date.now() + 31 * 24 * 3600 * 1000)
  const applied = await sql.begin(async tx => {
    if (eventId) {
      const [seen] = await tx`INSERT INTO billing_events (id, type) VALUES (${eventId.id}, ${eventId.type}) ON CONFLICT DO NOTHING RETURNING id`
      if (!seen) return false
    }
    // (one change of plan at a time for a person: which one is newer is asked below)
    await tx`SELECT 1 FROM users WHERE id = ${c.userId} FOR NO KEY UPDATE`
    // The subscription must be one we started for this very user: notes alone are not trusted
    const [own] = await tx<{ id: string; status: string }[]>`SELECT id, status FROM subscriptions WHERE razorpay_subscription_id = ${c.subscriptionId} AND user_id = ${c.userId} FOR UPDATE`
    if (!own) return false
    // One they changed from, charged once more or told late: it must not take the plan back and end the one they chose
    // (told late: one chosen later is on. Chosen = paid for, whichever checkout was opened first; a failed renewal was chosen when it began)
    const paid = own.status === 'created' ? c.payment?.paidAt ?? c.startedAt ?? new Date() : null
    const [newer] = own.status === 'active' ? [] : await tx`
      SELECT 1 FROM subscriptions n JOIN subscriptions o ON o.id = ${own.id}
      WHERE n.user_id = ${c.userId} AND n.razorpay_subscription_id IS NOT NULL AND n.status = 'active' AND n.expires_at > now()
        AND COALESCE((SELECT min(p.paid_at) FROM payments p WHERE p.razorpay_subscription_id = n.razorpay_subscription_id), n.created_at) > COALESCE(${paid}::timestamptz, o.created_at) LIMIT 1`
    if (own.status === 'replaced' || newer) {
      await tx`UPDATE subscriptions SET status = 'replaced', cancel_owed_at = COALESCE(cancel_owed_at, now()) WHERE id = ${own.id}`
      if (paid) logError(`billing: ${c.subscriptionId} was paid before the plan that is on and told after it: not turned on, to be refunded`, c.payment?.id ?? '')
      return false
    }
    await tx`UPDATE subscriptions SET status = 'active', plan = ${c.plan}, expires_at = ${expiresAt} WHERE id = ${own.id}`
    await tx`UPDATE users SET plan = ${c.plan} WHERE id = ${c.userId}`
    // ('ended': its renewal failed, but Razorpay can still charge it later)
    await tx`
      UPDATE subscriptions SET status = 'replaced', cancel_owed_at = now()
      WHERE user_id = ${c.userId} AND razorpay_subscription_id IS NOT NULL AND razorpay_subscription_id <> ${c.subscriptionId} AND status IN ('active', 'cancelled', 'ended')`
    return true
  })
  // The month's credits, once per payment (a repeat of the same payment changes nothing). Only for a
  // subscription this user really started: the notes in an event are not trusted on their own.
  const creditRef = c.payment?.id ?? paymentId
  if (creditRef) {
    const [mine] = await sql<{ id: string }[]>`SELECT id FROM subscriptions WHERE razorpay_subscription_id = ${c.subscriptionId} AND user_id = ${c.userId}`
    if (mine) {
      const r = await grantPlanCredits(c.userId, c.plan, `${c.subscriptionId}:${creditRef}`, expiresAt)
      // From the Trial to a plan: what is left of the trial's credits lasts as long as the plan's
      if (r.granted) await carryTrialCredits(c.userId, new Date(expiresAt.getTime() + 31 * 86_400_000))
    }
  }
  // The payment and its invoice, on every delivery: it is recorded once whatever the number of tries,
  // and a failure here answers an error so Razorpay sends the event again
  if (c.payment) await recordPayment(c.userId, c.subscriptionId, c.plan, c.payment)
  // A change of plan: the old subscription stops billing now (not now: startOwedSweep does). Razorpay waits for our answer: not long
  await Promise.race([stopOwed(c.userId), new Promise(r => setTimeout(r, 5000))])
  return applied
}

/** Razorpay's words for a subscription that charges no more */
const OVER = ['cancelled', 'completed', 'expired']
/** Stopped at Razorpay, or an error. `also`: states that do when it refuses */
async function stopNow(id: string, also: string[] = []): Promise<void> {
  // (refused: over already, or not reached? Its own record says)
  const r = await cancelRazorpaySubscription(id, false).catch(() => fetchRazorpaySubscription(id))
  if (![...OVER, ...also].includes(r.status)) throw new Error(`still ${r.status}`)
}
/**
 * Stops the subscriptions people changed from. Owed since the change itself, in its transaction, until Razorpay says
 * they are over: a copy of the site that dies in between, or a refused call, leaves nobody paying twice.
 */
export async function stopOwed(userId?: string): Promise<number> {
  await ensureBillingSchema()
  const owed = await sql<{ id: string }[]>`
    SELECT razorpay_subscription_id AS id FROM subscriptions
    WHERE cancel_owed_at IS NOT NULL AND status = 'replaced' ${userId ? sql`AND user_id = ${userId}` : sql``} 
    ORDER BY cancel_tried_at NULLS FIRST, cancel_owed_at LIMIT 50`
  let stopped = 0
  for (const { id } of owed) {
    try {
      // (the longest untried first: some that can't be stopped never keep the others waiting)
      await sql`UPDATE subscriptions SET cancel_tried_at = now() WHERE razorpay_subscription_id = ${id}`
      await stopNow(id)
      await sql`UPDATE subscriptions SET cancel_owed_at = NULL WHERE razorpay_subscription_id = ${id}`
      stopped++
    } catch (e) { logError(`billing: replaced subscription ${id} not stopped yet`, e) }
  }
  return stopped
}
/**
 * Before an account is deleted: everything that could still charge its person is stopped at Razorpay, or nothing is deleted
 * (afterwards nobody would know there was anything to stop). One Razorpay doesn't know under our keys can't charge either.
 */
export async function stopAllBefore(userId: string): Promise<void> {
  await ensureBillingSchema()
  // ('created': paid a moment ago, and not told yet)
  const subs = await sql<{ id: string; on: boolean }[]>`
    SELECT razorpay_subscription_id AS id, status = 'active' AS on FROM subscriptions WHERE user_id = ${userId} AND razorpay_subscription_id IS NOT NULL
      AND (status IN ('active', 'ended') OR cancel_owed_at IS NOT NULL OR (status = 'created' AND created_at > now() - interval '1 day'))`
  // ('created', never paid, and 'halted', given up on: no charge is coming. One that comes after all is stopped then: billing_gone)
  const stop = (some: { id: string }[]) => Promise.all(some.map(async ({ id }) => {
    try {
      await stopNow(id, ['created', 'halted'])
    } catch (e) {
      const said = (e as { razorpayStatus?: number }).razorpayStatus
      if (said === 400 || said === 404) return
      logError(`billing: subscription ${id} not stopped, its account is not deleted`, e)
      throw Object.assign(new Error('We couldn’t stop your plan’s payments just now, so nothing was deleted. Please try again in a few minutes.'), { status: 503, expose: true })
    }
  }))
  // (the plan they use last: when another one can't be stopped, it is still theirs)
  await stop(subs.filter(s => !s.on))
  await stop(subs.filter(s => s.on))
}
/** Once per copy of the site (instrumentation.ts). Stopping one twice is harmless. Not on a computer: its keys may be others */
export function startOwedSweep(): void {
  if (process.env.NODE_ENV !== 'production') return
  const run = () => { stopOwed().catch(e => logError('billing: owed cancels not looked at', e)) }
  setTimeout(run, 45_000).unref?.()
  setInterval(run, 5 * 60_000).unref?.()
}

/** A subscription is over. Paid time that is left stays: access ends when it runs out (see getUserPlan) */
export async function endSubscription(c: Extract<SubscriptionChange, { kind: 'ended' }>, eventId?: { id: string; type: string }): Promise<boolean> {
  await ensureBillingSchema()
  return sql.begin(async tx => {
    if (eventId) {
      const [seen] = await tx`INSERT INTO billing_events (id, type) VALUES (${eventId.id}, ${eventId.type}) ON CONFLICT DO NOTHING RETURNING id`
      if (!seen) return false
    }
    const halted = eventId?.type === 'subscription.halted'
    // Failed renewals (halted) end access now; a cancel keeps what was paid for
    await tx`
      UPDATE subscriptions SET status = ${halted ? 'ended' : 'cancelled'},
        expires_at = ${halted ? new Date() : c.expiresAt},
        -- (a failed renewal is told to its person: the account banner, lib/notices.ts)
        ended_reason = ${halted ? 'renewal_failed' : null}
      WHERE razorpay_subscription_id = ${c.subscriptionId} AND status <> 'replaced'`
    return true
  })
}

/**
 * The plan the user is on right now: the higher of the plan they pay for and a plan Shortcut's admin
 * gave them that is on now (givenPlan.ts; the admin never changes the paid plan)
 */
export async function effectivePlan(userId: string, storedPlan: string): Promise<string> {
  const [paid, given] = await Promise.all([paidUpPlan(userId, storedPlan), givenPlan(userId)])
  // (no plan: on QA a new account may have a free start, freeStart.ts)
  return freeStartPlan(userId, higherPlan(paid, given))
}

/** The plan paid for: a paid plan needs a paid-up Razorpay subscription (users from before payments have none and are left alone) */
async function paidUpPlan(userId: string, storedPlan: string): Promise<string> {
  if (storedPlan === 'free') return 'free'
  // The Trial pack lasts TRIAL_DAYS from its payment, then the account has no plan again
  if (storedPlan === 'trial') return (await trialSummary(userId)).active ? 'trial' : 'free'
  await ensureBillingSchema()
  const [row] = await sql<{ managed: boolean; valid: boolean }[]>`
    SELECT COUNT(*) > 0 AS managed,
      COALESCE(BOOL_OR(status IN ('active', 'cancelled') AND expires_at > ${new Date(Date.now() - GRACE_MS)}), false) AS valid
    FROM subscriptions WHERE user_id = ${userId} AND razorpay_subscription_id IS NOT NULL AND status <> 'created'`
  return row?.managed && !row.valid ? 'free' : storedPlan
}

/**
 * The Trial pack (credits.ts TRIAL_PACK): bought or not (it is once per account), and while it lasts.
 * Its paid order is the record: TRIAL_DAYS from the payment.
 */
export async function trialSummary(userId: string): Promise<{ used: boolean; active: boolean; endsAt: Date | null }> {
  await ensureCreditsSchema()
  const [row] = await sql<{ paid_at: Date }[]>`
    SELECT paid_at FROM topup_orders WHERE user_id = ${userId} AND pack = 'trial' AND status = 'paid' AND paid_at IS NOT NULL
    ORDER BY paid_at DESC LIMIT 1`
  if (!row) return { used: false, active: false, endsAt: null }
  const endsAt = new Date(new Date(row.paid_at).getTime() + TRIAL_DAYS * 86_400_000)
  return { used: true, active: endsAt > new Date(), endsAt }
}

/** Cancel at the end of the month already paid for */
export async function cancelMySubscription(userId: string) {
  await ensureBillingSchema()
  const [sub] = await sql<{ razorpay_subscription_id: string }[]>`
    SELECT razorpay_subscription_id FROM subscriptions
    WHERE user_id = ${userId} AND razorpay_subscription_id IS NOT NULL AND status = 'active' ORDER BY created_at DESC LIMIT 1`
  if (!sub) throw Object.assign(new Error('You have no active subscription to cancel.'), { status: 404, expose: true })
  const r = await cancelRazorpaySubscription(sub.razorpay_subscription_id, true)
  const endsAt = typeof r.current_end === 'number' ? new Date(r.current_end * 1000) : null
  await sql`UPDATE subscriptions SET status = 'cancelled', expires_at = COALESCE(${endsAt}, expires_at) WHERE razorpay_subscription_id = ${sub.razorpay_subscription_id}`
  return { endsAt }
}

/** Renewal or end date and state, for the plan page */
export async function subscriptionSummary(userId: string) {
  await ensureBillingSchema()
  const [row] = await sql<{ status: string; plan: string; expires_at: Date | null }[]>`
    SELECT status, plan, expires_at FROM subscriptions
    WHERE user_id = ${userId} AND razorpay_subscription_id IS NOT NULL AND status IN ('active', 'cancelled')
    ORDER BY created_at DESC LIMIT 1`
  return row ? { status: row.status, plan: row.plan, expiresAt: row.expires_at } : null
}

/** After the browser's payment: Razorpay's own record of the subscription, to confirm it is ours and when it renews */
export async function activateAfterCheckout(userId: string, subscriptionId: string, paymentId: string) {
  await ensureBillingSchema()
  const [own] = await sql<{ plan: string }[]>`SELECT plan FROM subscriptions WHERE razorpay_subscription_id = ${subscriptionId} AND user_id = ${userId}`
  if (!own) throw Object.assign(new Error('Unknown subscription'), { status: 404, expose: true })
  const remote = await fetchRazorpaySubscription(subscriptionId)
  const plan = paidPlan(own.plan)
  // (when it was paid, not when the page told us: a plan paid for since stays on)
  const paidAt = await fetchRazorpayPayment(paymentId).then(p => (p.created_at ? new Date(p.created_at * 1000) : undefined), () => undefined)
  const on = await activate({
    kind: 'active', subscriptionId, userId, plan, startedAt: paidAt,
    expiresAt: typeof remote.current_end === 'number' ? new Date(remote.current_end * 1000) : null,
  }, undefined, paymentId)
  // The invoice for this payment (the webhook brings the same payment later: it is recorded once)
  await recordCheckoutPayment(userId, subscriptionId, plan, paymentId).catch(e => console.error('[billing] could not record the checkout payment:', e instanceof Error ? e.message : e))
  // (the page says the plan that is on)
  const now = on ? plan : paidPlan((await sql<{ plan: string }[]>`SELECT plan FROM users WHERE id = ${userId}`)[0]?.plan)
  return { plan: now, planName: PLANS[now].name }
}
