import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { BrandLogo } from '@/components/ui/brand-logo'
import { launchSettings } from '@/server/services/launchSettings'
import { Countdown } from './Countdown'
import { LaunchScene } from './LaunchScene'
import './launch.css'

// The launch countdown (lib/launchGate.ts): every page shows this until LAUNCH_AT, with the address left
// as typed. Made fresh on every visit: the time left must come from now, not from the build.
// The look (user, 2026-11-28): a big-teaser mood in Shortcut's style — LaunchScene (the room) and Countdown
// (the numbers, the last ten seconds, the reveal); styles in launch.css.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Shortcut — something big is coming',
  description: 'Transcribe, clip, and edit vertical videos in Telugu, Hindi, and Hinglish.',
  // (not kept by search engines as the homepage: the real one is back after the launch)
  robots: { index: false, follow: false },
}

const istDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric',
})
const istTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
})

export default async function LaunchPage() {
  // (the admin's Launch page, else LAUNCH_AT)
  const { at } = await launchSettings()
  // No launch time set: the middleware never shows this page, so an address typed by hand goes home
  if (at === null) redirect('/')

  const when = (
    <time dateTime={new Date(at).toISOString()}>
      {istDate.format(at)}<span className="ln-dot" aria-hidden>◆</span>{istTime.format(at).toLowerCase()} IST
    </time>
  )

  return (
    <div className="ln-root" data-stage="count">
      <LaunchScene />
      <div className="ln-page">
        <header className="ln-top"><BrandLogo shine /></header>
        <Countdown
          launchAt={at} serverNow={Date.now()} when={when}
          tagline="Transcribe, clip, and edit vertical videos in Telugu, Hindi, and Hinglish."
        />
        {/* Razorpay's website review opens these signed out: they stay reachable during the countdown */}
        <footer className="ln-foot">
          <Link href="/pricing">Pricing</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/refunds">Refunds</Link>
          <Link href="/support">Support</Link>
        </footer>
      </div>
    </div>
  )
}
