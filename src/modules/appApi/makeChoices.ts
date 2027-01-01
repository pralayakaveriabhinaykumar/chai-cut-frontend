import type { z } from 'zod'
import sql from '@/lib/db'
import { aiBrollAllowed } from '@/lib/aiBrollAccess'
import { qualityQuestion, qualityQuestionWords } from '@/lib/clipQuality'
import { VIDEO_FONTS } from '@/lib/shared/videoFonts'
import { CAPTION_TEMPLATE_LIST, CAPTION_TEMPLATES, applyTemplate } from '@/modules/captions/templates'
import { TEXT_PRESETS } from '@/modules/editor/textStyle'
import type { PictureBox } from '@/modules/editor/pictureBox'
import { listBrandKits } from '@/server/services/brandKits'
import { video } from './data'
import type { MakeChoices } from './contract'

const hex = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : null)

/** The kit that goes on when none is chosen: the default one, else the newest of their own (the website's Make my clips starts on that one) */
export const kitUsed = <K extends { shared_by?: string | null; data: { is_default?: boolean } }>(kits: K[]): K | undefined =>
  kits.find(k => k.data.is_default) ?? kits.filter(k => !k.shared_by).at(-1)

/** AI B-rolls are open to some people only, by id or email */
export async function mayUseAiBrolls(userId: string): Promise<boolean> {
  const [u] = await sql`SELECT email FROM users WHERE id = ${userId}`
  return aiBrollAllowed(process.env, { id: userId, email: u?.email as string | undefined })
}

/** Every caption look, as the phone draws it in its picker */
export const captionLooks = () => CAPTION_TEMPLATE_LIST.map(t => ({ id: t.id, name: t.label, group: t.group, color: t.color, highlight: t.hl, box: t.box ?? null, upper: !!t.upper }))

/** The website's own lists (its Make my clips card), so a look added there is on the phone too */
export async function makeChoices(userId: string, videoId: string): Promise<z.infer<typeof MakeChoices>> {
  await video(userId, videoId)
  const [{ kits }, [v], aiBrolls] = await Promise.all([
    listBrandKits(userId),
    sql`SELECT (to_jsonb(v)->>'width')::int AS width, (to_jsonb(v)->>'height')::int AS height, to_jsonb(v)->'picture_box' AS picture,
      to_jsonb(v)->'splits_anyway' AS anyway FROM videos v WHERE id = ${videoId}`,
    mayUseAiBrolls(userId),
  ])
  const q = qualityQuestion(v?.width && v.height ? { width: v.width, height: v.height } : null, v?.picture as Partial<PictureBox> | null)
  return {
    captionStyles: captionLooks(),
    titleStyles: TEXT_PRESETS.map(({ id, name, style: s }) => ({
      id, name, color: hex(s.color), box: hex(s.bg_color), edge: hex(s.stroke_color), upper: !!s.uppercase,
    })),
    titleFonts: VIDEO_FONTS.filter(f => f.family !== 'sans-serif').map(f => f.family),
    brandKits: kits.map(k => ({
      id: k.id, name: k.name, isDefault: k.data.is_default === true,
      // (a kit that brings its captions or title: they come on, in its look)
      captions: k.data.captions?.on === true, title: k.data.title?.on !== false, logo: !!k.data.logo?.path,
    })),
    brandKit: kitUsed(kits)?.id ?? null,
    aiBrolls,
    quality: q ? { ...qualityQuestionWords(q), answer: typeof v?.anyway === 'boolean' ? v.anyway : null } : null,
  }
}

/** A caption look by its name, as the website sends it */
export function captionStyleOf(id: string | null | undefined) {
  const t = id ? CAPTION_TEMPLATES[id] : undefined
  if (!t) return null
  const { template, animation, color, highlight_color, uppercase } = applyTemplate(t)
  return { template, animation, color, highlight_color, uppercase }
}
