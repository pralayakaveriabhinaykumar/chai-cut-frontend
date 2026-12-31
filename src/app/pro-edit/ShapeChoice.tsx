'use client'

/** The shape of a new edit (PRO_WIDE on the server): upright unless they choose wide */
const SHAPES = [
  { id: 'upright', name: 'Upright', size: '9:16', for: 'Reels, Shorts' },
  { id: 'wide', name: 'Wide', size: '16:9', for: 'YouTube' },
] as const
export type Shape = (typeof SHAPES)[number]['id']

export function ShapeChoice({ shape, onChoose, locked }: { shape: Shape; onChoose: (s: Shape) => void; locked?: boolean }) {
  return (
    <div className="sh" role="radiogroup" aria-label="Shape of the video">
      {SHAPES.map(s => (
        <label key={s.id} className={`sh-one${shape === s.id ? ' sh-one--on' : ''}`}>
          <input type="radio" name="shape" value={s.id} checked={shape === s.id} disabled={locked} onChange={() => onChoose(s.id)} />
          <i className={`sh-pic sh-pic--${s.id}`} aria-hidden />{s.name}<small>{s.size}, {s.for}</small>
        </label>
      ))}
      {shape === 'wide' && <p className="sh-note">For someone talking to the camera. Montages, vlogs, voiceovers and tutorials are made upright for now.</p>}
    </div>
  )
}
