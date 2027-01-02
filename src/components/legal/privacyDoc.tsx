import Link from 'next/link'
import { Clock, Cookie, Database, Link2, Lock, Mail, RefreshCw, Share2, ShieldCheck, Sparkles, UserCheck } from 'lucide-react'
import { type LegalCard } from '@/components/legal/LegalCardPage'
import { COMPANY } from '@/lib/company'
import { EmailLink } from '@/components/ui/email-link'

// Privacy Policy: its words, shared by its page (app/privacy) and the popup in the profile menu
// (components/ui/account-menu.tsx) — one place to change them.
const UPDATED = 'January 1, 2027'
const mail = <EmailLink />

// The services named in "Sharing of Information" must stay in step with the code (src/lib, src/server/services).
export const privacyCards: LegalCard[] = [
  {
    icon: Database,
    title: 'Information We Collect',
    body: <>We collect information you provide directly to us when you create an account, upload or import videos, edit clips, choose a plan, or request support. This includes your name, email address, password (stored only in hashed form), the videos and audio you upload, any images or logos you add, your edits, and your plan and usage details. When we process your videos we also create transcripts and AI results such as clip moments, hooks, titles, captions and hashtags, and our servers receive basic technical data such as your IP address and device and browser type. In our mobile apps, we ask for access to your photos, videos and files only so you can pick a video to upload and save finished clips. We do not collect your contacts or precise location. If you choose to connect a YouTube or Instagram account, we receive the account data described under Connected YouTube and Instagram Accounts, and only that. Shortcut is meant for people aged 18 and over, and we do not knowingly collect data from children.</>,
  },
  {
    icon: Sparkles,
    title: 'How We Use Your Information',
    body: <>We use the information we collect to create and secure your account, verify your email with a one-time code, store and transcribe your videos, find the best moments, write captions and text, render your clips, manage your plan and usage limits, provide support, prevent misuse, and communicate with you about your account and important changes to the service. We do not use your videos for advertising, and we do not use them to train our own AI models.</>,
  },
  {
    icon: Share2,
    title: 'Sharing of Information',
    body: <>Your videos and clips are private to your account and are only published if you download and post them yourself, or if you post them to a YouTube or Instagram account you have connected. We never sell your personal data to third parties. Information is only shared with trusted service providers who process it on our behalf to run Shortcut: Cloudflare (storing your videos and clips), our hosting providers (the servers that process your videos, and our database with your account and project data), Google Gemini, Google’s AI (it receives the sound of your videos, the text of what is said and, for some clips, still pictures from them, to write your captions, titles and hashtags and to pick the moments for your clips), Anthropic Claude (AI that reads the text of what is said for some editing features), Resend (sending email codes), Razorpay (payments for paid plans), Expo (delivering notifications in our mobile app), Pixabay, Coverr, Unsplash and Wikimedia Commons (only the search words for stock videos and photos), and Google Analytics (how the website is used, as described under Cookies &amp; Tracking). In our mobile app we ask for your permission before any part of a video is sent to AI. We may also share information when the law requires it or to protect the rights and safety of our users.</>,
  },
  {
    icon: Link2,
    title: 'Connected YouTube and Instagram Accounts',
    body: <>
      You can choose to connect your YouTube channel or your Instagram professional account to Shortcut (at <a href="https://integrations.shortcutapp.in" target="_blank" rel="noopener noreferrer">integrations.shortcutapp.in</a>) to see how your videos perform and to post the videos you choose. Connecting is optional, and you can disconnect at any time.
      <br /><br />
      <strong>YouTube.</strong> Shortcut uses YouTube API Services. With your permission it reads your channel’s name, handle, ID, profile picture, subscriber, view and video counts, your recent videos’ titles, thumbnails, dates, views, likes and comments (youtube.readonly); your channel’s analytics for the last 28 days such as views, watch time, average view duration, subscribers gained and lost, traffic sources and per-video analytics (yt-analytics.readonly); and it uploads a video to your channel, with its title, description, audience setting, visibility and optional thumbnail, only when you press Submit (youtube.upload). Shortcut never edits or deletes your existing YouTube videos. By connecting YouTube you also agree to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube Terms of Service</a>, and Google’s handling of your data is described in the <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google Privacy Policy</a>.
      <br /><br />
      <strong>Instagram.</strong> With your permission (instagram_basic, instagram_manage_insights, instagram_content_publish) Shortcut reads your Instagram professional account’s username, name, profile picture, biography, website, follower, following and post counts, your account insights for the last 30 days, and your Reels’ and posts’ metrics such as views, reach, likes, comments, saves, shares and watch time; and it publishes a Reel to your account only when you press Post. The Reel file you post is stored privately for up to 24 hours so Instagram can fetch it, then deleted.
      <br /><br />
      <strong>How we use and protect it.</strong> This data is used only to show your own channel and account information and performance to you, and to post the videos you ask us to post. It is not used for advertising, not sold, not used to train AI models, and not shared with anyone except Google and Meta themselves when you post or refresh your data. Access tokens are stored encrypted, and only you can see your connected data.
      <br /><br />
      <strong>How long we keep it.</strong> YouTube statistics are deleted within 30 calendar days. All other YouTube API Data we store, such as your channel details and upload history, is refreshed or deleted within 30 calendar days; unfinished upload details are deleted after 24 hours. Your Instagram posting history is kept until you disconnect. We check each connection daily, and if you have removed Shortcut’s access we delete the data stored for it.
      <br /><br />
      <strong>Deletion within 7 days.</strong> When you ask us to delete your data, disconnect YouTube, or delete your account, we delete all stored YouTube API Data, including backup copies, as soon as possible and within 7 calendar days.
      <br /><br />
      <strong>Disconnecting and deleting.</strong> Disconnect in Shortcut deletes the stored connection, its tokens and all data stored for it; for YouTube we also revoke Shortcut’s access with Google. You can also remove access yourself at any time in your <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">Google Account’s third-party connections</a> (or <a href="https://security.google.com/settings/security/permissions" target="_blank" rel="noopener noreferrer">security settings</a>), or for Instagram in your Meta business settings under Integrations → Connected apps; Meta then tells us to delete your data, and we do. Deleting your data in Shortcut does not delete anything on YouTube or Instagram itself. To ask us to delete it, write to {mail}.
      <br /><br />
      Shortcut’s use and transfer of information received from Google APIs to any other app will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.
    </>,
  },
  {
    icon: Lock,
    title: 'Data Security',
    body: <>We implement commercially reasonable technical and organisational security measures designed to protect your information from loss, theft, misuse, and unauthorised access, including encrypted connections (HTTPS), hashed passwords, private storage for your videos with time-limited access links, and limited staff access. Payments for paid plans are processed by our payment partner, and we never store your full card details.</>,
  },
  {
    icon: Cookie,
    title: 'Cookies & Tracking',
    body: <>We use the cookies and similar on-device storage that Shortcut needs to work, such as keeping you signed in and remembering your settings. We also use Google Analytics to understand how people find and use Shortcut so we can improve it: for example which pages are visited, where visitors come from, which features and editor tools are used, and when an account is created or a plan or credits are bought. Google Analytics sets its own cookies (named “_ga”) and receives a random identifier for your browser, your device and browser type, your approximate location (country and city, worked out from your IP address, which Google Analytics does not store) and, when you are signed in, our internal number for your account. We never send Google your name, email address, videos, clip titles or anything you type, and Google keeps this information for up to 14 months. We have turned off Google’s advertising features, we do not use advertising cookies, we do not track you across other apps or websites, and we do not sell this information. You can opt out of Google Analytics at any time with Google’s <a href="https://tools.google.com/dlpage/gaoptout" target="_blank" rel="noopener noreferrer">opt-out browser add-on</a>, by blocking its cookies in your browser, or by writing to us at {mail}. You may control other cookie settings through your browser, but blocking Shortcut’s own cookies will sign you out and may limit certain features.</>,
  },
  {
    icon: UserCheck,
    title: 'Your Rights',
    body: <>You have the right to access, correct, or delete your personal data at any time, and to withdraw your consent, as provided under India’s Digital Personal Data Protection Act, 2023. You can update your name and password in Account settings, and delete your account and all of its data from Account settings → Delete my account (see <Link href="/delete-account">Delete your account</Link>). To request a copy of your data or exercise any other right, please contact us at {mail}. We will respond within 30 days. If you ask us to delete your data, all stored YouTube API Data, including backup copies, is deleted within 7 calendar days of your request.</>,
  },
  {
    icon: Clock,
    title: 'Data Retention',
    body: <>We retain your account data for as long as your account is active. Your videos, with their clips and transcripts, are deleted automatically when your plan’s storage period ends (shown on our pricing page, counted from each upload); we email you a few days before, and on plans that offer it you can choose to keep a video. You can also delete them at any time. If your plan ends, your videos are deleted 7 days later. When you delete your account, we delete your account details, videos, audio, clips, transcripts and project data, email you to confirm, and backup copies are removed within 30 days. Stored YouTube API Data is deleted sooner: all of it, including backup copies, within 7 calendar days of a deletion request or of your account being deleted, and any YouTube API Data other than statistics is refreshed or deleted within 30 calendar days while your account is active. We keep limited records, such as payment and tax records (invoices), only as long as the law requires, usually up to 8 years. If your account used the Trial pack or was blocked by us, we also keep a one-way code made from your email address (never the address itself), so the Trial can’t be claimed twice and a blocked account can’t return; the Trial part of it is removed after 2 years.</>,
  },
  {
    icon: RefreshCw,
    title: 'Changes to This Policy',
    body: <>We may update this Privacy Policy from time to time. We will notify you of any significant changes by posting the new policy on this page and updating the ‘Last updated’ date. We encourage you to review this policy periodically to stay informed about how we protect your information.</>,
  },
  {
    icon: Mail,
    title: 'Contact Us',
    body: <>If you have any questions about this Privacy Policy or our data practices, please contact our Grievance Officer at {mail} or <a href={`tel:${COMPANY.phone.replace(/\s/g, '')}`}>{COMPANY.phone}</a>, or write to us at: {COMPANY.legalName}, {COMPANY.address.join(', ')}, India.</>,
  },
]

export const PRIVACY_DOC = { badge: 'Data Protection', badgeIcon: ShieldCheck, title: 'Privacy Policy', updated: UPDATED }
