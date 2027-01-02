import sql from '@/lib/db'

let ready: Promise<void> | null = null
/** The billing tables, made once per process (the same way the worker adds its own columns) */
export function ensureBillingSchema(): Promise<void> {
  ready ??= (async () => {
    await sql`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS razorpay_subscription_id TEXT`
    // Why a subscription ended (user, 2026-11-26): 'renewal_failed' when Razorpay couldn't charge it (halted), so the
    // site can tell its person; NULL for one cancelled, or ended because the account was deleted
    await sql`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS ended_reason TEXT`
    // A replaced subscription Razorpay has not yet said it stopped (billing.ts stopOwed)
    // (once, with the column: those replaced before it were asked to stop a single time, and nobody knows whether they did)
    await sql`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'subscriptions' AND column_name = 'cancel_owed_at') THEN
          ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS cancel_owed_at TIMESTAMPTZ;
          UPDATE subscriptions SET cancel_owed_at = now() WHERE status = 'replaced' AND razorpay_subscription_id IS NOT NULL;
        END IF;
      END $$`
    await sql`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS cancel_tried_at TIMESTAMPTZ`
    // The subscriptions of accounts deleted for good (Razorpay's ids, nothing of the person): a payment for one of them is stopped
    await sql`CREATE TABLE IF NOT EXISTS billing_gone (razorpay_subscription_id TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now())`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_razorpay_sub_uq ON subscriptions (razorpay_subscription_id) WHERE razorpay_subscription_id IS NOT NULL`
    await sql`
      CREATE TABLE IF NOT EXISTS billing_plans (
        plan TEXT NOT NULL, amount_paise INTEGER NOT NULL, razorpay_plan_id TEXT NOT NULL,
        PRIMARY KEY (plan, amount_paise)
      )`
    // A Razorpay plan exists only under the keys that made it (test and live keys are different accounts),
    // so the cache is kept per key: swapping keys makes new plans instead of reusing ones that are not there
    await sql`ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS key_id TEXT NOT NULL DEFAULT ''`
    await sql`ALTER TABLE billing_plans DROP CONSTRAINT IF EXISTS billing_plans_pkey`
    // (2026-11-22) Plans in dollars too: a Razorpay plan has one currency, so the cache is kept per currency
    // (amount_paise is then cents; rows from before are rupees). Its unique index replaces billing_plans_uq
    // (plan, amount_paise, key_id), which is dropped once.
    await sql`ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'INR'`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS billing_plans_cur_uq ON billing_plans (plan, amount_paise, key_id, currency)`
    await sql`DROP INDEX IF EXISTS billing_plans_uq`
    // One row per webhook event handled: a delivery Razorpay repeats is recognised and skipped
    await sql`
      CREATE TABLE IF NOT EXISTS billing_events (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, received_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    // Every payment taken, with its invoice: the customer's details and the tax are kept as they
    // were when it was issued, so an invoice never changes afterwards
    await sql`
      CREATE TABLE IF NOT EXISTS payments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        -- kept when the account is deleted (tax records): the link is cleared, the customer's details stay on the row
        user_id UUID REFERENCES users(id) ON DELETE SET NULL,
        razorpay_payment_id TEXT NOT NULL UNIQUE,
        razorpay_subscription_id TEXT,
        plan TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        paid_at TIMESTAMPTZ NOT NULL,
        invoice_no TEXT UNIQUE,
        gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
        taxable_paise INTEGER NOT NULL DEFAULT 0,
        cgst_paise INTEGER NOT NULL DEFAULT 0,
        sgst_paise INTEGER NOT NULL DEFAULT 0,
        igst_paise INTEGER NOT NULL DEFAULT 0,
        place_of_supply TEXT,
        customer JSONB NOT NULL DEFAULT '{}'::jsonb,
        seller JSONB NOT NULL DEFAULT '{}'::jsonb,
        emailed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS payments_user_idx ON payments (user_id, paid_at DESC)`
    // (user, 2026-11-21) Every payment has two papers: a receipt (its own numbers, receipt_no) and, once we have a
    // GSTIN, a tax invoice (invoice_no). invoice_issued_at: when its invoice was made, if later than the payment
    // (payments taken before the GSTIN was set got theirs afterwards: invoices.ts ensureDocuments)
    await sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS receipt_no TEXT UNIQUE`
    await sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS invoice_issued_at TIMESTAMPTZ`
    // (2026-11-22) A payment in dollars (an export of services: no GST, place of supply 96): amount_paise and the
    // tax columns are then cents, and base_amount_paise is what Razorpay settled in rupees, when it said
    await sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'INR'`
    await sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS base_amount_paise INTEGER`
    // (2026-12-02) Razorpay's word on where the card was issued: false = in India. A dollar payment from an Indian
    // card still gets its export invoice, but the admin marks it and the admins are emailed to check it (the user's
    // choice). NULL: not said (payments before this, or a method Razorpay doesn't mark)
    await sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS card_international BOOLEAN`
    // The last invoice number of each financial year (numbers run 1, 2, 3 … with no gaps)
    await sql`CREATE TABLE IF NOT EXISTS billing_counters (fy TEXT PRIMARY KEY, last INTEGER NOT NULL)`
    // What a customer wants on their invoices
    await sql`
      CREATE TABLE IF NOT EXISTS billing_profiles (
        user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        name TEXT, gstin TEXT, state_code TEXT, address TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
  })().catch(e => { ready = null; throw e })
  return ready
}

