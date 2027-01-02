import { redirect, notFound } from 'next/navigation'
import { headers } from 'next/headers'
import { requireUser } from '@/server/auth'
import { EditorShell } from './EditorShell'
import { EditorShellMobile } from './EditorShellMobile'
import sql from '@/lib/db'
import { mayProEdit } from '@/server/services/proEditAccess'
import { proEditChatOf } from '@/server/services/proEditChat'
import { isProEditTitle } from '@/modules/editor/proSimple'
import { creditsMode } from '@/lib/credits'
import { balance, ensureFreeGrant, sweep } from '@/server/services/credits'
import { listBrandKits } from '@/server/services/brandKits'
import { openClip, type ClipRow } from '@/server/services/clipEdit'
import { toolGuides } from '@/server/services/toolGuides'
import { freeExports } from '@/server/services/export'
import { burstOn, getHooks, hooksOn } from '@/server/services/hooks'
import { colourGradeOn, videoEnhanceOn } from '@/server/services/look'
import { cleanBrandOn } from '@/lib/shared/brandOn'
import { copyRangeOn } from '@/server/services/copyPieces'
import { cleanSoundOn, cleanSoundView, NO_CLEAN_SOUND } from '@/server/services/cleanSound'
import { thumbnailsOn } from '@/server/switches'
import { copyMode } from '@/modules/editor/copyPieces'

export const dynamic = 'force-dynamic'

export default async function EditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ clipId: string }>
  searchParams: Promise<{ layout?: string; from?: string; tool?: string }>
}) {
  const { clipId } = await params
  const { layout: layoutParam, from, tool } = await searchParams
  // Which clip board it was opened from (the dashboard's AI edit / Manual edit choice): "Clip board" goes back to that one
  const backStart = from === 'ai' || from === 'manual' ? from : undefined
  const initialLayout = layoutParam === 'horizontal' ? 'horizontal' : 'vertical'

  const ua = (await headers()).get('user-agent') ?? ''
  // (user 2026-12-26: phones open the FULL editor too, laid out for a phone in globals.css — every tool; the older
  // separate phone editor, EditorShellMobile, is kept but no longer shown. false = back to the old phone editor)
  const PHONES_GET_FULL_EDITOR = true   // (ON 2026-12-29, user: "turn it on" — phones get the full editor, laid out for a phone)
  const isMobile = !PHONES_GET_FULL_EDITOR && /Mobi|Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(ua)

  const user = await requireUser()
  if (!user) redirect('/login')

  const [clip] = await sql`
    SELECT c.*, v.storage_path, v.status AS video_status, v.user_id, v.title AS video_title, v.duration_ms AS video_duration_ms,
      to_jsonb(v)->>'proxy_path' AS proxy_path,
      -- (the picture inside the video's black bars, once the worker has found it: jobs/picture.ts)
      to_jsonb(v)->'picture_box' AS picture_box,
      -- (its height in pixels and the owner's low-quality answer, once kept: the Auto format's upscale limit — lib/clipQuality.ts)
      (to_jsonb(v)->>'height')::int AS video_px_h, (to_jsonb(v)->>'splits_anyway')::boolean AS video_splits_anyway
    FROM clips c JOIN videos v ON v.id = c.video_id
    WHERE c.id = ${clipId}
  `
  if (!clip || clip.user_id !== user.id) notFound()

  // The top bar's credit balance and brand kits, read alongside the rest (user, 2026-11-17: its Credits and Brand
  // buttons popped in a moment after the page). Either failing: the editor reads it itself once open, as before
  // A Pro edit's clip: the chat it came from (spec 008: Simple Pro mode, "Back to chat")
  const proChatStart = isProEditTitle(clip.title as string | null) || /^Pro edit:/.test(String(clip.video_title ?? ''))
    ? proEditChatOf(user.id, clipId).catch(() => null) : Promise.resolve(null)
  const headStart = Promise.all([
    (async () => {
      if (creditsMode() === 'off') return null
      await ensureFreeGrant(user.id)
      await sweep(user.id)
      const b = await balance(user.id)
      return { balance: b.balance, held: b.held, nextExpiry: b.nextExpiry ? { amount: b.nextExpiry.amount, at: b.nextExpiry.at.toISOString() } : null }
    })().catch(() => undefined),
    listBrandKits(user.id).catch(() => undefined),
    // The timeline tools' little loops: until the first finished export, or as the Guide page's switch says
    // ('always': the Guide's switch is on, so the loops show every time, not only a tool's first 2: ToolHints)
    toolGuides(user.id).then((g): boolean | 'always' => (g.chosen && g.on ? 'always' : g.on)).catch(() => true),
    // A Make my clips clip's first export is in its price (user, 2026-11-21): its Export shows no credits
    clip.ai_edit_job_id && !clip.output_storage_path
      ? freeExports([clipId]).then(f => f.has(clipId)).catch(() => false) : Promise.resolve(false),
    // The clip's hooks that are ready (signed links, as the hook panel gets them): a hook at the clip's start is
    // playable on the first frame. Read by the editor itself, it came 25 s after the page (user, 2026-12-10: black at load)
    hooksOn()
      ? getHooks(user.id, clipId).then(s => s.hooks.filter(h => h.status === 'ready' && h.hook_video_id && h.url)).catch(() => undefined)
      : Promise.resolve(undefined),
  ])

  // Spec 015 COPY_MODE=range (both switches): the editor plays the original and asks for copies in pieces
  // (useCopyPieces), not one whole-video copy. Unset = today
  const copyRange = copyRangeOn() && copyMode(process.env.NEXT_PUBLIC_COPY_MODE) === 'range'

  const {
    signedUrl, words, pendingJob, captionStyles, textOverlays, audioTracks, initialMusicUrls, transitions, segments, overlays, outputUrl, aiMade,
  } = await openClip(user.id, clip as unknown as ClipRow, { initialLayout, copyRange, made: !isMobile })

  const cleanSound = cleanSoundOn()
    ? await cleanSoundView(clipId, (clip as { clean_sound?: Parameters<typeof cleanSoundView>[1] }).clean_sound ?? null).catch(() => NO_CLEAN_SOUND) : null

  const shellProps = {
    clip: {
      ...clip, output_url: outputUrl, captions_pending: !!pendingJob,
      // No editing copy yet (a video from before they were made): the editor asks for one
      needs_proxy: !copyRange && !clip.proxy_path && clip.video_status === 'ready' && !!clip.storage_path,
    } as unknown as Parameters<typeof EditorShell>[0]['clip'],
    videoUrl: signedUrl,
    words,
    initialSegments: segments ?? [],
    initialCaptionStyles: captionStyles ?? [],
    initialTextOverlays: textOverlays ?? [],
    initialAudioTracks: audioTracks ?? [],
    initialMusicUrls,
    // The clip's own sound (Music panel); read loosely so it works before the backend adds the columns
    initialOriginalSound: {
      volume: clip.original_volume == null ? 1 : Number(clip.original_volume),
      muted: clip.original_muted === true,
    },
    initialBrand: cleanBrandOn((clip as { brand?: unknown }).brand),
    initialTransitions: transitions ?? [],
    initialOverlays: overlays ?? [],
    lookTools: { enhance: videoEnhanceOn(), colour: colourGradeOn() },
  }

  const [initialCredits, initialBrandKits, toolGuideLoops, exportIncluded, initialHooks] = await headStart
  const proChat = await proChatStart, thumbnails = await thumbnailsOn(), proEditOpen = (!proChat && !isProEditTitle(clip.title as string | null)) || await mayProEdit(user.id)
  return isMobile ? <EditorShellMobile {...shellProps} thumbnails={thumbnails} cleanSound={cleanSound} addedPlay={burstOn()} />
    : <EditorShell {...shellProps} cleanSound={cleanSound} backStart={backStart} aiMade={aiMade} initialCredits={initialCredits} initialBrandKits={initialBrandKits} toolGuideLoops={toolGuideLoops} toolGuideWho={user.id} exportIncluded={exportIncluded} thumbnails={thumbnails} openTool={thumbnails && tool === 'thumbnail' ? 'thumbnail' : undefined} hooksEnabled={hooksOn()} initialHooks={initialHooks} proChat={proChat} proEditOpen={proEditOpen} />
}
