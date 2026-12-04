'use client'

import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { BrandLogo } from '@/components/ui/brand-logo'

/**
 * The legal pages' top (user, 2026-12-04, "B — logo only"): on a wide screen just the Shortcut logo, where every other
 * page has it (the login bar's height and side space), in place of the "Back to Home" link. It goes home, or to the
 * dashboard when signed in. Phones keep the back link and no bar (legal.css).
 */
export function LegalLogoBar() {
  const { status } = useSession()
  const signedIn = status === 'authenticated'
  return (
    <header className="legal-bar">
      <Link href={signedIn ? '/dashboard' : '/'} className="legal-bar-logo" aria-label={signedIn ? 'Shortcut dashboard' : 'Shortcut home'}>
        <BrandLogo />
      </Link>
    </header>
  )
}
