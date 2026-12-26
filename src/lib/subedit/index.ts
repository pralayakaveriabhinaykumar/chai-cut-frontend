// Copy of mobileR src/editor/subedit/index.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import { checkAndRepair } from './check'
import { autoCutaways } from './auto'
import { withManualCutaways } from './cutaway'
import { plan } from './plan'
import { framedWide } from './wide'
import type { Cast, CheckReport, FBox, ManualCutaway, PlanSection, SubEditOptions } from './types'

export { clearViews, toReframe } from './apply'
export { shotAt, shotKey, tapAt, type ShotHere } from './shots'
export { CUTAWAY_MS, DEFAULT_OPTIONS } from './types'
export type { AutoReason, Cast, CastPerson, CheckReport, PlanSection, SubEditOptions, ViewLayout } from './types'

/**
 * Sub-edit: from a reading of the clip (the cast) to a checked plan. Pure and quick (no reading of
 * the video here), so changing a choice — leave someone out, merge two people, "who's talking" —
 * plans again at once.
 */
export function subEdit(cast: Cast, opts: SubEditOptions, canvasAR: number): { sections: PlanSection[]; report: CheckReport; ms: number } {
  const t0 = Date.now()
  // Black bars: everything is planned inside the real picture, so no crop can show a bar
  const { inside, back } = intoPicture(cast)
  const first = plan(inside, opts, canvasAR)
  const repaired = checkAndRepair(first.sections, first.people, inside, opts, canvasAR)
  // Zoomed-out shots with nobody to follow: framed where the eye goes, not on a small face in a corner
  const checked = { ...repaired, sections: framedWide(repaired.sections, inside, first.people) }
  // Cutaways, put in after the check (the plan around them stays as it is): the ones the person placed, and the
  // automatic ones (a guest's namaste, the crowd, the speaker turning to someone)
  const manual = opts.cutaways?.length && cast.picture ? insideTaps(opts.cutaways, cast.picture) : opts.cutaways ?? []
  const auto = autoCutaways(checked.sections, inside, first.people, opts, manual)
  const taps = manual.length || auto.length ? { ...opts, cutaways: [...manual, ...auto] } : opts
  const sections = withManualCutaways(checked.sections, inside, first.people, taps, canvasAR)
  const report = { ...checked.report, cutaways: sections.filter((s) => s.cutaway).map((s) => ({ atMs: Math.round(s.startMs), who: s.cutaway!.who, auto: s.cutaway!.auto })) }
  for (const s of sections) for (const slot of s.slots) slot.path = slot.path.map(back)
  // Film style with black bars: the crop was planned inside the picture at its full height; shown at the
  // whole frame's height instead (bars and all), it is enlarged no more than a 9:16 crop of the frame must be
  if (cast.picture) for (const s of sections) if (s.film && s.layout === 'vertical') for (const slot of s.slots) slot.path = slot.path.map(fullHeight)
  return { sections, report, ms: Date.now() - t0 }
}

/** A crop grown to the frame's whole height about its centre, its shape kept (and kept inside the frame) */
function fullHeight(b: FBox): FBox {
  const k = 1 / Math.max(1e-6, b.h)
  const w = Math.min(1, b.w * k), cx = b.x + b.w / 2
  return { x: Math.min(1 - w, Math.max(0, cx - w / 2)), y: 0, w, h: 1 }
}

/** The cast as seen inside the picture's black bars (and the way back to the whole frame) */
function intoPicture(cast: Cast): { inside: Cast; back: (b: FBox) => FBox } {
  const pic = cast.picture
  if (!pic || pic.length !== 4) return { inside: cast, back: (b) => b }
  const [px, py, pw, ph] = pic
  const to = <T extends FBox>(b: T): T => ({ ...b, x: (b.x - px) / pw, y: (b.y - py) / ph, w: b.w / pw, h: b.h / ph })
  return {
    inside: {
      ...cast,
      width: cast.width * pw,
      height: cast.height * ph,
      frames: cast.frames.map((f) => ({
        ...f, s: f.s.map(to),
        ...(f.tx ? { tx: f.tx.map(([x, y, w, h]) => [(x - px) / pw, (y - py) / ph, w / pw, h / ph]) } : {}),
        ...(f.ac ? { ac: [(f.ac[0] - px) / pw, (f.ac[1] - py) / ph, f.ac[2] / pw] } : {}),
        ...(f.hp ? { hp: f.hp.map(([x, y, w, ...r]) => [(x - px) / pw, (y - py) / ph, w / pw, ...r.slice(0, 3), r[3] === -9 ? -9 : (r[3] - px) / pw, r[4] === -9 ? -9 : (r[4] - py) / ph]) } : {}),
      })),
    },
    back: (b) => ({ x: px + b.x * pw, y: py + b.y * ph, w: b.w * pw, h: b.h * ph }),
  }
}

/** The cutaways' taps as seen inside the picture's black bars */
function insideTaps(taps: ManualCutaway[], pic: number[]): ManualCutaway[] {
  if (pic.length !== 4) return taps
  const [px, py, pw, ph] = pic
  return taps.map((t) => ({ ...t, x: (t.x - px) / pw, y: (t.y - py) / ph }))
}
