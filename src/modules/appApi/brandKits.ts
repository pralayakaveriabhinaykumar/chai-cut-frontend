import type { z } from 'zod'
import { foundFromLink, foundList, withFoundBrand, coloursForNewLogo, MAX_BRAND_FONTS, type BrandCaptions, type BrandKit, type BrandKitData } from '@/lib/shared/brandKit'
import { VIDEO_FONTS } from '@/lib/shared/videoFonts'
import { brandFromLink } from '@/server/services/brandFromLink'
import { createBrandKit, deleteBrandKit, listBrandKits, updateBrandKit, uploadBrandFont, uploadBrandLogo } from '@/server/services/brandKits'
import { loadSharp } from '@/server/services/brandStyle'
import { captionLooks, captionStyleOf } from './makeChoices'
import type { AppBrandKit, BrandKitChange } from './contract'

// The app's brand kit pages: the website's own services. The app sends only what was changed, and it is put into the
// kit as it is now, so settings the app doesn't show (the Branded card, more caption looks) stay as the website left them.

const err = (message: string, status: number, code: string) => Object.assign(new Error(message), { status, code })

const out = (k: BrandKit): z.infer<typeof AppBrandKit> => {
  const { colors, logo, title, captions: c } = k.data
  return {
    id: k.id, name: k.name, isDefault: k.data.is_default, sharedBy: k.shared_by ?? null, canEdit: !k.shared_by || k.role === 'edit',
    colors: { main: colors.main, accent: colors.accent, extra: colors.extra },
    logo: { url: logo.path ? k.logo_url ?? null : null, on: !!logo.path, colours: logo.colours, size: logo.size, opacity: logo.opacity, corner: logo.corner, show: logo.show, seconds: logo.seconds, smart: logo.smart },
    handle: k.data.handle, title: { on: title.on, font: title.font, color: title.color },
    captions: { on: c.on, look: c.template, font: c.font, color: c.color, highlight: c.highlight_color },
    fonts: k.data.fonts,
  }
}

export async function brandKits(userId: string) {
  const { kits, limit } = await listBrandKits(userId)
  return { kits: kits.map(out), limit, looks: captionLooks(), fonts: VIDEO_FONTS.filter(f => f.family !== 'sans-serif').map(f => f.family) }
}

export const newBrandKit = async (userId: string, name?: string) => out(await createBrandKit(userId, { name }))
export const dropBrandKit = async (userId: string, kitId: string) => { await editable(userId, kitId); await deleteBrandKit(userId, kitId) }

async function editable(userId: string, kitId: string): Promise<BrandKit> {
  const kit = (await listBrandKits(userId)).kits.find(k => k.id === kitId)
  if (!kit) throw err('Brand kit not found', 404, 'not_found')
  if (kit.shared_by && kit.role !== 'edit') throw err('Only its owner, or someone who can edit it, can change this kit.', 403, 'forbidden')
  return kit
}

export async function changeBrandKit(userId: string, kitId: string, b: z.infer<typeof BrandKitChange>) {
  await editable(userId, kitId)
  const c = b.captions
  // (a look brings its colours and capitals, as in the website's kit)
  const look = (c?.look === undefined ? {} : c.look === null ? { template: null } : captionStyleOf(c.look)) as Partial<BrandCaptions> | null
  if (!look) throw err('That caption look is gone. Choose another.', 400, 'bad_request')
  const change = (d: BrandKitData): BrandKitData => {
    const data: BrandKitData = {
      ...d,
      ...(b.isDefault !== undefined && { is_default: b.isDefault }),
      ...(b.handle !== undefined && { handle: b.handle.replace(/^@+/, '') }),
      // (chosen by hand: a new logo leaves them alone)
      ...(b.colors && { colors: { ...d.colors, ...b.colors, auto: false } }),
      ...(b.title && { title: { ...d.title, ...b.title } }),
      ...(c && {
        captions: {
          ...d.captions, ...(c.look !== undefined && { ...look, lowercase: false, gradient: null }), ...(c.on !== undefined && { on: c.on }), ...(c.font !== undefined && { font: c.font }),
          ...(c.color && { color: c.color, gradient: null }), ...(c.highlight && { highlight_color: c.highlight }),
        },
      }),
    }
    if (b.logo) {
      const { remove, ...l } = b.logo
      data.logo = remove ? { ...d.logo, path: null, ratio: null, colours: [], source: null } : { ...d.logo, ...l, ...(l.corner && { x: null, y: null }) }
    }
    if (b.removeFont) {
      const f = b.removeFont, without = (v: string | null) => (v === f ? null : v)
      data.fonts = data.fonts.filter(x => x.family !== f)
      data.title = { ...data.title, font: without(data.title.font) }
      data.captions = { ...data.captions, font: without(data.captions.font) }
    }
    return data
  }
  return out(await updateBrandKit(userId, kitId, { name: b.name, data: change }))
}

/** A logo put up and on the kit, with its colours when nobody chose the kit's */
export async function setKitLogo(userId: string, kitId: string, file: File) {
  await editable(userId, kitId)
  const up = await uploadBrandLogo(userId, file)
  const m = await (await loadSharp())?.(Buffer.from(await file.arrayBuffer())).metadata().catch(() => null)
  const ratio = m?.width && m.height ? ((m.orientation ?? 1) > 4 ? m.width / m.height : m.height / m.width) : 1
  const colours = up.colors?.palette ?? []
  return out(await updateBrandKit(userId, kitId, {
    data: (d: BrandKitData) => ({ ...d, logo: { ...d.logo, path: up.path, ratio, colours, source: null }, colors: coloursForNewLogo(d, colours) ?? d.colors }),
  }))
}

/** The brand read from a website or profile link; `found`: what it gave, in words */
export async function fillKit(userId: string, kitId: string, url: string) {
  await editable(userId, kitId)
  const f = foundFromLink(await brandFromLink(userId, url))
  const kit = await editable(userId, kitId)
  const unnamed = !kit.shared_by && /^Brand kit( \d+)?$/.test(kit.name.trim())
  return { kit: out(await updateBrandKit(userId, kitId, { ...(unnamed && f.name?.trim() && { name: f.name }), data: (d: BrandKitData) => withFoundBrand(d, f) })), found: foundList(f) }
}

export async function addKitFont(userId: string, kitId: string, file: File) {
  const full = (d: BrandKitData) => { if (d.fonts.length >= MAX_BRAND_FONTS) throw err(`A kit holds ${MAX_BRAND_FONTS} fonts. Remove one first.`, 400, 'bad_request') }
  full((await editable(userId, kitId)).data)
  const font = await uploadBrandFont(userId, file)
  return out(await updateBrandKit(userId, kitId, { data: (d: BrandKitData) => { full(d); return { ...d, fonts: [...d.fonts, font] } } }))
}
