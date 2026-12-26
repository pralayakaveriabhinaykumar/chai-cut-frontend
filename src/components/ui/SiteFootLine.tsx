import Link from 'next/link'
import { COMPANY } from '@/lib/company'

/**
 * The footer's one line, the same on every page that has the slim footer (user, 2026-12-04, design audit point 8):
 * "© year Shortcut · Stoory Marketing Private Limited" and Terms · Privacy · Refunds · Support. Used by the sign-in
 * screens (.auth-foot), the error pages (.nf-foot), the legal pages and Plans (.site-foot). Home keeps its own big
 * footer. Where the footer also shows on phones (.nf-foot), Refunds is wide screens only (.sf-refunds).
 */
export function SiteFootLine({ label = 'Legal and help' }: { label?: string }) {
  return (
    <>
      <span>© {new Date().getFullYear()} Shortcut<span className="sf-co"> · {COMPANY.legalName}</span></span>
      <nav aria-label={label}>
        <Link href="/terms">Terms</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/refunds" className="sf-refunds">Refunds</Link>
        <Link href="/support">Support</Link>
        {/* (the open-source models Sub-edit uses: app/credits — wide screens only, as Refunds) */}
        <Link href="/credits" className="sf-refunds">Credits</Link>
      </nav>
    </>
  )
}
