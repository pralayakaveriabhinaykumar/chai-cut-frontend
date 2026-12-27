'use client'
/**
 * The picked pro edit graphic's settings (overlays.graphic): its words and its colours, changed live — the preview
 * draws it with the pro edit's own renderer (GraphicFrame) and the export draws it again the same way. Move it and
 * change its size on the preview, its timing on the timeline, as any video on top.
 */
import { useEffect, useMemo, useState } from 'react'
import type { GraphicLayer } from '@chai-cut/shared'
import { GRAPHIC_COLOURS, graphicColour, graphicFields, graphicName, hexOf, hiddenPieces, pieceEdits, withGraphicColour, withGraphicText, withPieceEdit, withPieceText, withoutPieceEdits, type GraphicPiece, type PieceEdit } from '@/lib/shared/graphics'
import { NO_PIECES, useGraphicPieces } from '@/modules/editor/graphicBoxes'
import { hostedRenderer } from './GraphicFrame'


/** `graphic`: the picked one — a graphic on top (overlays) or a full-screen / split one playing in the video's parts */
export function GraphicPanel({ graphic, onChange, ownerId = null, simple = false, where, onRemove, removeNote, onBack }: { graphic: GraphicLayer | null; onChange: (g: GraphicLayer) => void
  /** The overlay it is (its pieces, reported by the live preview, can then be changed one by one) */
  ownerId?: string | null
  /** Simple Pro mode (spec 008 stage 4): its words, its colours and Remove — no pieces, sizes or turns */
  simple?: boolean
  /** Where it is ("0:14 · full screen"), under its name */
  where?: string
  onRemove?: () => void
  /** Why it can't be removed here (shown in Remove's place) */
  removeNote?: string
  /** Back to the list of graphics */
  onBack?: () => void }) {
  const g = graphic
  const pieces = useGraphicPieces(st => (ownerId && st.owner === ownerId ? st.pieces : NO_PIECES))
  const picked = useGraphicPieces(st => (ownerId && st.owner === ownerId ? st.picked : null))
  const pick = useGraphicPieces(st => st.pick)
  const fields = useMemo(() => graphicFields(g?.spec), [g?.spec])
  const [hosted, setHosted] = useState<string | null>(null)
  useEffect(() => { void hostedRenderer().then(setHosted) }, [])

  if (simple) return <SimpleGraphic g={g} fields={fields} where={where} onChange={onChange} onRemove={onRemove} removeNote={removeNote} onBack={onBack} />
  if (!g) {
    return <div data-graphic-panel className="p-4 text-sm" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>
      Pick a graphic on the preview (a card, a sticker, a title from your pro edit) to change its words and colours.
    </div>
  }
  const name = graphicName(g.spec)
  // (made with another version of the designs than this website's copy: noted for us — an untouched one plays as drawn,
  // a changed one is drawn again at export with the current designs, as the preview shows it)
  if (g.renderer && hosted && g.renderer !== hosted) console.info('[graphic] drawn with renderer', g.renderer, '— this site has', hosted)
  return (
    <div data-graphic-panel className="flex flex-col gap-4 p-4">
      <div>
        <p className="text-sm font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>{name}</p>
        <p className="text-xs mt-1" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>
          {ownerId
            ? 'Click any word or box on the preview: drag it to move, pull its handles to resize, the round one to turn it, double-click words to type. What you see is what exports.'
            : 'Change the words and colours here — the preview shows it as it will come out.'}
        </p>
      </div>

      {ownerId && picked && <PieceSettings g={g} pieces={pieces} picked={picked} onPick={path => pick(ownerId, path)} onChange={onChange} only="picked" />}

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

      {ownerId && <PieceSettings g={g} pieces={pieces} picked={picked} onPick={path => pick(ownerId, path)} onChange={onChange} only="list" />}

      {g.edited && <p className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>Changed — drawn again when you export.</p>}

    </div>
  )
}

/** Simple Pro mode's graphic: its words, its colours, Remove (asked once) */
function SimpleGraphic({ g, fields, where, onChange, onRemove, removeNote, onBack }: {
  g: GraphicLayer | null; fields: ReturnType<typeof graphicFields>; where?: string
  onChange: (g: GraphicLayer) => void; onRemove?: () => void; removeNote?: string; onBack?: () => void
}) {
  const [sure, setSure] = useState(false)
  useEffect(() => setSure(false), [g?.spec])
  const back = onBack && (
    <button type="button" onClick={onBack} data-graphics-back className="self-start text-xs font-medium hover:underline" style={{ color: 'rgb(var(--ed-fg) / 0.7)' }}>
      ← All graphics
    </button>
  )
  if (!g) return (
    <div data-graphic-panel data-simple className="flex flex-col gap-3 p-4 text-sm" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>
      {back}
      <p>Click a graphic on the video, or pick one from the list, to change it.</p>
    </div>
  )
  return (
    <div data-graphic-panel data-simple className="flex flex-col gap-4 p-4">
      {back}
      <div>
        <p className="text-sm font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>{graphicName(g.spec)}</p>
        {where && <p className="text-xs mt-0.5" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>{where}</p>}
      </div>
      {fields.length > 0 ? (
        <div className="flex flex-col gap-3" data-graphic-words>
          {fields.map(f => (
            <label key={f.path} className="flex flex-col gap-1">
              <span className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>{f.label}</span>
              <input className="rounded-md px-2.5 py-1.5 text-sm" style={inputStyle} value={f.value} maxLength={120} aria-label={f.label}
                onChange={e => onChange(withGraphicText(g, f.path, e.target.value))} />
            </label>
          ))}
        </div>
      ) : <p className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>This one has no words to change.</p>}
      <div className="flex flex-wrap gap-4" data-graphic-colours>
        {GRAPHIC_COLOURS.map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.7)' }}>
            <input type="color" value={graphicColour(g, k)} aria-label={`${label} colour`}
              onChange={e => onChange(withGraphicColour(g, k, e.target.value))}
              style={{ width: 28, height: 28, border: 0, background: 'transparent', padding: 0, cursor: 'pointer' }} />
            {label}
          </label>
        ))}
      </div>
      {onRemove && (sure ? (
        <div className="flex items-center gap-2" data-graphic-remove-confirm>
          <span className="text-xs flex-1" style={{ color: 'rgb(var(--ed-fg) / 0.7)' }}>Take it out of the video?</span>
          <button type="button" onClick={() => setSure(false)} className="rounded-md px-2.5 py-1.5 text-xs" style={{ border: '1px solid rgb(var(--ed-fg) / 0.15)', color: 'rgb(var(--ed-fg))' }}>Keep</button>
          <button type="button" onClick={onRemove} data-graphic-remove-yes className="rounded-md px-2.5 py-1.5 text-xs font-semibold" style={{ background: '#ef4444', color: '#fff' }}>Remove</button>
        </div>
      ) : (
        <button type="button" onClick={() => setSure(true)} data-graphic-remove className="self-start rounded-md px-3 py-1.5 text-xs font-medium"
          style={{ border: '1px solid rgb(239 68 68 / 0.5)', color: '#ef4444' }}>Remove this graphic</button>
      ))}
      {!onRemove && removeNote && <p className="text-xs" data-graphic-remove-note style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>{removeNote}</p>}
      {g.edited && <p className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>Changed — in your next download.</p>}
    </div>
  )
}

const KIND_NAMES: Record<GraphicPiece['kind'], string> = { box: 'Box', text: 'Text', icon: 'Icon', shape: 'Shape' }
const inputStyle = { background: 'rgb(var(--ed-fg) / 0.06)', color: 'rgb(var(--ed-fg))', border: '1px solid rgb(var(--ed-fg) / 0.12)' }

function Num({ label, value, onChange, step = 1, min, max }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void; step?: number; min?: number; max?: number }) {
  return (
    <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>
      {label}
      <input type="number" className="rounded-md px-2 py-1 text-xs w-full" style={inputStyle} step={step} min={min} max={max}
        value={value ?? ''} placeholder="—"
        onChange={e => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />
    </label>
  )
}
function Colour({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.7)' }}>
      <input type="color" value={value} onChange={e => onChange(e.target.value.toUpperCase())}
        style={{ width: 26, height: 26, border: 0, background: 'transparent', padding: 0, cursor: 'pointer' }} />
      {label}
    </label>
  )
}

/** One piece of the graphic, changed on its own: picked on the preview (PieceLayer) or from the list here */
function PieceSettings({ g, pieces, picked, onPick, onChange, only }: {
  g: GraphicLayer; pieces: GraphicPiece[]; picked: string | null; onPick: (path: string | null) => void; onChange: (g: GraphicLayer) => void
  /** The picked piece's settings (shown first), or the list of pieces */
  only: 'picked' | 'list'
}) {
  const edits = pieceEdits(g)
  const p = pieces.find(x => x.path === picked) ?? null
  const ed: PieceEdit = (picked && edits[picked]) || {}
  const set = (patch: PieceEdit) => { if (picked) onChange(withPieceEdit(g, picked, patch)) }
  const changedCount = Object.keys(edits).length
  const hidden = hiddenPieces(g)
  if (only === 'list') return (
    <div className="flex flex-col gap-2.5" data-piece-list>
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wide" style={{ color: 'rgb(var(--ed-fg) / 0.5)' }}>Pieces{changedCount ? ` · ${changedCount} changed` : ''}</p>
        {changedCount > 0 && <button type="button" className="text-[11px] underline" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }} onClick={() => onChange(withoutPieceEdits(g))}>Reset all</button>}
      </div>
      {!pieces.length && <p className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.5)' }}>Stop the video on the graphic to pick its pieces (click one on the preview).</p>}
      {pieces.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {pieces.map(x => (
            <button key={x.path} type="button" onClick={() => onPick(x.path === picked ? null : x.path)}
              className="rounded px-2 py-1 text-[11px] max-w-[11rem] truncate"
              style={{ background: x.path === picked ? 'rgb(200 255 0 / 0.16)' : 'rgb(var(--ed-fg) / 0.05)', border: `1px solid ${x.path === picked ? 'rgb(200 255 0 / 0.6)' : 'rgb(var(--ed-fg) / 0.1)'}`, color: 'rgb(var(--ed-fg))' }}>
              {KIND_NAMES[x.kind]}{x.text ? ` · ${x.text}` : ''}{edits[x.path] ? ' ●' : ''}
            </button>
          ))}
        </div>
      )}
      {hidden.length > 0 && (
        <div className="flex items-center justify-between text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>
          <span>{hidden.length === 1 ? '1 piece hidden' : `${hidden.length} pieces hidden`}</span>
          <button type="button" className="underline" data-show-hidden
            onClick={() => onChange(hidden.reduce((acc, path) => withPieceEdit(acc, path, { hidden: undefined }), g))}>Show again</button>
        </div>
      )}
    </div>
  )
  return (
    <div className="flex flex-col gap-2.5" data-piece-settings>
      {p && (
        <div className="flex flex-col gap-2.5 rounded-md p-2.5" style={{ border: '1px solid rgb(200 255 0 / 0.35)' }}>
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>{KIND_NAMES[p.kind]}{p.text ? ` · ${p.text}` : ''}</p>
            {edits[p.path] && <button type="button" className="text-[11px] underline" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }} onClick={() => onChange(withoutPieceEdits(g, p.path))}>Reset this piece</button>}
          </div>
          {p.kind === 'text' && (
            <input className="rounded-md px-2.5 py-1.5 text-sm" style={inputStyle} maxLength={160} aria-label="Words"
              value={ed.text ?? p.text}
              onChange={e => onChange(withPieceText(g, { path: p.path, text: ed.text ?? p.text }, e.target.value))} />
          )}
          {p.kind === 'text' && (
            <div className="grid grid-cols-3 gap-2">
              <Num label="Size" value={ed.font_size ?? p.font_size} min={6} max={700} onChange={v => set({ font_size: v })} />
              <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>Weight
                <select className="rounded-md px-1.5 py-1 text-xs" style={inputStyle} value={ed.weight ?? p.weight} onChange={e => set({ weight: Number(e.target.value) })}>
                  {[300, 400, 500, 600, 700, 800, 900].map(w => <option key={w} value={w}>{w}</option>)}
                </select>
              </label>
              <Num label="Spacing" value={ed.letter_spacing} step={0.5} onChange={v => set({ letter_spacing: v })} />
              <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>Font
                <select className="rounded-md px-1.5 py-1 text-xs" style={inputStyle} value={ed.family ?? ''} onChange={e => set({ family: (e.target.value || undefined) as PieceEdit['family'] })}>
                  <option value="">As designed</option><option value="head">Title</option><option value="body">Body</option><option value="mono">Mono</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>Capitals
                <select className="rounded-md px-1.5 py-1 text-xs" style={inputStyle} value={ed.upper === undefined ? '' : ed.upper ? 'on' : 'off'} onChange={e => set({ upper: e.target.value === '' ? undefined : e.target.value === 'on' })}>
                  <option value="">As designed</option><option value="on">ALL CAPS</option><option value="off">As typed</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>Align
                <select className="rounded-md px-1.5 py-1 text-xs" style={inputStyle} value={ed.align ?? ''} onChange={e => set({ align: (e.target.value || undefined) as PieceEdit['align'] })}>
                  <option value="">As designed</option><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option>
                </select>
              </label>
            </div>
          )}
          {(p.kind === 'box' || p.kind === 'shape' || p.kind === 'icon') && (
            <div className="grid grid-cols-3 gap-2">
              <Num label="Width" value={ed.w ?? p.w} min={8} onChange={v => set({ w: v })} />
              <Num label="Height" value={ed.h ?? p.h} min={8} onChange={v => set({ h: v })} />
              {p.kind !== 'icon' && <Num label="Corners" value={ed.radius ?? p.radius} min={0} onChange={v => set({ radius: v })} />}
              {p.kind === 'box' && <Num label="Inner space" value={ed.pad} min={0} onChange={v => set({ pad: v })} />}
              <Num label="Size ×" value={ed.scale} step={0.05} min={0.2} max={5} onChange={v => set({ scale: v })} />
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Num label="Move →" value={ed.dx} onChange={v => set({ dx: v })} />
            <Num label="Move ↓" value={ed.dy} onChange={v => set({ dy: v })} />
            <Num label="See-through" value={ed.alpha} step={0.05} min={0} max={1} onChange={v => set({ alpha: v })} />
            <Num label="Turn °" value={ed.rotate} step={1} min={-180} max={180} onChange={v => set({ rotate: v })} />
          </div>
          <div className="flex flex-wrap gap-3">
            {p.kind === 'text' && <Colour label="Colour" value={ed.color ?? hexOf(p.color)} onChange={v => set({ color: v })} />}
            {(p.kind === 'box' || p.kind === 'shape') && <Colour label="Fill" value={ed.bg ?? hexOf(p.bg)} onChange={v => set({ bg: v })} />}
            {p.kind === 'box' && <Colour label="Border" value={ed.border ?? '#FFFFFF'} onChange={v => set({ border: v })} />}
            <label className="flex items-center gap-1.5 text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.7)' }}>
              <input type="checkbox" checked={!!ed.hidden} onChange={e => set({ hidden: e.target.checked || undefined })} /> Hide
            </label>
          </div>
          <p className="text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.45)' }}>On the preview: drag it to move, its handles to resize{p.kind === 'text' ? ' (the corner: bigger words), double-click to type' : ''}. Delete hides it, Esc lets it go.</p>
        </div>
      )}
    </div>
  )
}
