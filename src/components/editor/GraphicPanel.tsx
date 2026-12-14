'use client'
/**
 * The picked pro edit graphic's settings (overlays.graphic): its words and its colours, changed live — the preview
 * draws it with the pro edit's own renderer (GraphicFrame) and the export draws it again the same way. Move it and
 * change its size on the preview, its timing on the timeline, as any video on top.
 */
import { useEffect, useMemo, useState } from 'react'
import type { GraphicLayer } from '@chai-cut/shared'
import { GRAPHIC_COLOURS, graphicColour, graphicFields, graphicName, withGraphicColour, withGraphicText } from '@/lib/shared/graphics'
import { hostedRenderer } from './GraphicFrame'


/** `graphic`: the picked one — a graphic on top (overlays) or a full-screen / split one playing in the video's parts */
export function GraphicPanel({ graphic, onChange }: { graphic: GraphicLayer | null; onChange: (g: GraphicLayer) => void }) {
  const g = graphic
  const fields = useMemo(() => graphicFields(g?.spec), [g?.spec])
  const [hosted, setHosted] = useState<string | null>(null)
  useEffect(() => { void hostedRenderer().then(setHosted) }, [])

  if (!g) {
    return <div data-graphic-panel className="p-4 text-sm" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>
      Pick a graphic on the preview (a card, a sticker, a title from your pro edit) to change its words and colours.
    </div>
  }
  const name = graphicName(g.spec)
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
              onChange={e => onChange(withGraphicText(g, f.path, e.target.value))} />
          </label>
        ))}
      </div>}

      <div className="flex flex-wrap gap-4">
        {GRAPHIC_COLOURS.map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.7)' }}>
            <input type="color" value={graphicColour(g, k)} aria-label={`${label} colour`}
              onChange={e => onChange(withGraphicColour(g, k, e.target.value))}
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
