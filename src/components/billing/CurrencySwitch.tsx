'use client'

import type { Currency } from '@/lib/currency'
import { COMPANY } from '@/lib/company'

/**
 * Which currency the pricing pages are in. No switch (user, 2026-11-30: "Seeing only the currency of where you are,
 * with no switch"): the time zone decides (useCurrency), because the rupee prices are lower than the dollar ones
 * (₹49 against $1.99, ₹599 against $9) and a rupee payment is invoiced with Indian GST — a switch would let a
 * customer abroad pick rupees. Shown dollars, a visitor is told who they are for and how to pay in rupees from India;
 * shown rupees, nothing is said. Once the account has paid, a line says which currency it pays in.
 */
export function CurrencySwitch({ currency, locked, available = true }: { currency: Currency; onChange: (c: Currency) => void; locked: boolean; available?: boolean }) {
  // Dollars switched off (currency.ts usdPaymentsOn): nothing to choose, nothing said (an account paying in dollars still sees its line)
  if (!available && !(locked && currency !== 'INR')) return null
  if (locked) {
    return <p className="st-hint text-center" style={{ margin: 0 }}>Your account pays in {currency === 'INR' ? 'Indian rupees (₹)' : 'US dollars ($)'}.</p>
  }
  if (currency === 'INR') return null
  return (
    <p className="st-hint text-center" style={{ margin: 0 }}>
      Prices in US dollars, for customers outside India. In India? Write to{' '}
      <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> to pay in rupees.
    </p>
  )
}
