'use client'
/**
 * The picked pro edit graphic's settings (overlays.graphic): its words and its colours, changed live — the preview
 * draws it with the pro edit's own renderer (GraphicFrame) and the export draws it again the same way. Move it and
 * change its size on the preview, its timing on the timeline, as any video on top.
 */
import { useEffect, useMemo, useState } from 'react'
import type { Overlay } from '@chai-cut/shared'
import { GRAPHIC_COLOURS, graphicColour, graphicFields, withGraphicColour, withGraphicText } from '@/lib/shared/graphics'
import { hostedRenderer } from './GraphicFrame'

const TEMPLATE_NAMES: Record<string, string> = {
  card_pair: 'Two cards', side_card: 'Side card', sticker: 'Sticker', meter: 'Meter', cta_bar: 'Call to action', chips: 'Chips',
  list: 'List', steps: 'Steps', counter: 'Number', title: 'Title', lower_third: 'Name tag', bracket: 'Bracket', checklist: 'Checklist',
  app_pair: 'Two apps', app_row: 'Apps', product_card: 'Product card', type: 'Designed words', doodle: 'Doodle', quote: 'Quote',
}

export function GraphicPanel({ overlay, onChange }: { overlay: Overlay | null; onChange: (u: Partial<Overlay>) => void }) {
  const g = overlay?.graphic ?? null
  const fields = useMemo(() => graphicFields(g?.spec), [g?.spec])
  const [hosted, setHosted] = useState<string | null>(null)
  useEffect(() => { void hostedRenderer().then(setHosted) }, [])

  if (!overlay || !g) {
    return <div data-graphic-panel className="p-4 text-sm" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>
      Pick a graphic on the preview (a card, a sticker, a title from your pro edit) to change its words and colours.
    </div>
  }
  const name = TEMPLATE_NAMES[String(g.spec.template ?? '')] ?? 'Graphic'
  const differs = !!(g.renderer && hosted && g.renderer !== hosted)
  return (
    <div data-graphic-panel className="flex flex-col gap-4 p-4">
      <div>
        <p className="text-sm font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>{name}</p>
        <p className="text-xs mt-1" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>
          Change the words and colours here — the preview shows it as it will come out. Drag it on the preview to move it,
          its corners to resize; drag its bar on the timeline to change when it shows.
        </p>
      </div>

      {fields.length > 0 && <div className="flex flex-col gap-3">
        {fields.map(f => (
          <label key={f.path} className="flex flex-col gap-1">
            <span className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>{f.label}</span>
            <input
              className="rounded-md px-2.5 py-1.5 text-sm"
              style={{ background: 'rgb(var(--ed-fg) / 0.06)', color: 'rgb(var(--ed-fg))', border: '1px solid rgb(var(--ed-fg) / 0.12)' }}
              value={f.value} maxLength={120} aria-label={f.label}
              onChange={e => onChange({ graphic: withGraphicText(g, f.path, e.target.value) })} />
          </label>
        ))}
      </div>}

      <div className="flex flex-wrap gap-4">
        {GRAPHIC_COLOURS.map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.7)' }}>
            <input type="color" value={graphicColour(g, k)} aria-label={`${label} colour`}
              onChange={e => onChange({ graphic: withGraphicColour(g, k, e.target.value) })}
              style={{ width: 28, height: 28, border: 0, background: 'transparent', padding: 0, cursor: 'pointer' }} />
            {label}
          </label>
        ))}
      </div>

      {g.edited && <p className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>Changed — drawn again when you export.</p>}
      {differs && <p className="text-xs" style={{ color: '#f59e0b' }}>
        This graphic was made with another version of the designs: the preview may differ slightly from the export.
      </p>}
    </div>
  )
}
