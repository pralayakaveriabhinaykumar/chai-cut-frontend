'use client'

import { useCallback, useEffect, useState } from 'react'
import { currencyFromTimeZone, usdPaymentsOn, type Currency } from './currency'

// Which currency the pricing pages show (user, 2026-11-22: "Auto, locked at first payment"; 2026-11-30: no switch):
//   1. an account that has paid: its own (`locked`, from /api/billing/plan)
//   2. the browser's time zone: India's is rupees, anywhere else dollars
// (a pick saved in the browser by the old ₹ / $ switch is not used: the switch let a customer abroad pick rupees)
// The first frame is rupees (the server can't know the time zone), then the guess. While dollars are switched off
// (currency.ts usdPaymentsOn) it is always rupees (`available` false).

export function useCurrency(locked?: Currency | null): { currency: Currency; setCurrency: (c: Currency) => void; locked: boolean; available: boolean } {
  const available = usdPaymentsOn()
  const [picked, setPicked] = useState<Currency>('INR')
  useEffect(() => {
    let tz: string | undefined
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { tz = undefined }
    setPicked(available ? currencyFromTimeZone(tz) : 'INR')
  }, [available])
  const setCurrency = useCallback((c: Currency) => {
    setPicked(c)
  }, [])
  return { currency: locked ?? picked, setCurrency, locked: !!locked, available }
}
