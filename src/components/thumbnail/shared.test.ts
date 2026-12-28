import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drawnFrom, EMPTY } from './shared'

test('the first covers come before any cut-out photo: they are drawn, the page does not fall over', () => {
  const plan = { text: { top: '', key: 'A', bottom: '' }, designs: [{ back: { kind: 'color' }, paint: { url: 'https://x/a.jpg?1', rows: [] } }], tone: 'neutral', question: null, number: null, topic: '', label: '', strip: '', stickers: [] }
  const t = (photos: unknown[]) => ({ clip_id: 'c', status: 'done', plan, photos, picks: {}, uploads: {}, people: [], choice: null, brand: null }) as never
  const before = drawnFrom('c', t([]), EMPTY)
  assert.ok(before.includes('https://x/a.jpg'))
  assert.notEqual(before, drawnFrom('c', t([{ url: 'https://x/p.png?1' }]), EMPTY))
})
