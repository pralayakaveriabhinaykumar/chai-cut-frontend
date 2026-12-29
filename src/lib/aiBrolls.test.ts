import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanAiBroll, cleanAiBrolls, withAiBrolls, aiBrollCredits, isAiAlt, AI_LABEL, withAiLabel, hasAiLabel, isAiPicture } from './aiBrolls'

const photo = (n: number, credit: string) => ({
  ref: `wikimedia:${n}`, provider: 'wikimedia', kind: 'photo', title: `Charminar ${n}`, preview: '',
  thumb: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/C${n}.jpg/500px-C${n}.jpg`,
  url: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/C${n}.jpg/1280px-C${n}.jpg`, width: 1280, height: 960, duration: 0, credit,
})
const video = {
  ref: 'pixabay:7', provider: 'pixabay', title: 'rain', thumb: 'https://cdn.pixabay.com/video/7/t.jpg', preview: 'https://cdn.pixabay.com/video/7/p.mp4',
  url: 'https://cdn.pixabay.com/video/7/v.mp4', width: 1280, height: 720, duration: 9,
}
const ravi = 'Ravi Kumar · CC BY-SA 4.0 · Wikimedia Commons'

test('a clip note\'s AI B-rolls are made safe: bad ids, bad pictures and broken entries left out', () => {
  const out = cleanAiBrolls({
    'part-1': { kind: 'video', start_ms: 3000.4, end_ms: 6000, said: 'it rained all night', queries: ['rain on a street', 7], alts: [video], at: 0 },
    'photo-1': { kind: 'photo', start_ms: 12000, end_ms: 14500, said: 'Charminar daggara', queries: ['Charminar crowd'], photo: 'Charminar', alts: [video, photo(1, ravi)], at: 1 },
    'bad id!': { kind: 'video', start_ms: 0, end_ms: 1, said: '', queries: [], alts: [video], at: 0 },
    'no-pick': { kind: 'video', start_ms: 0, end_ms: 2000, said: '', queries: [], alts: [video], at: 3 },
    'evil': { kind: 'video', start_ms: 0, end_ms: 2000, said: '', queries: [], alts: [{ ...video, thumb: 'javascript:alert(1)' }], at: 0 },
  })
  assert.deepEqual(Object.keys(out), ['part-1', 'photo-1'])
  assert.equal(out['part-1'].start_ms, 3000)
  assert.deepEqual(out['part-1'].queries, ['rain on a street'])
  assert.equal(out['photo-1'].alts[1].kind, 'photo')
  assert.equal(out['photo-1'].alts[1].credit, ravi)
  assert.equal(out['photo-1'].photo, 'Charminar')
  assert.deepEqual(cleanAiBrolls(null), {})
  assert.deepEqual(cleanAiBrolls([1, 2]), {})
})

test('saved with the note: only those still in the clip; none left: the note as it was', () => {
  const all = cleanAiBrolls({
    a: { kind: 'video', start_ms: 3000, end_ms: 6000, said: 's', queries: ['q'], alts: [video], at: 0 },
    b: { kind: 'photo', start_ms: 9000, end_ms: 11000, said: 's', queries: ['q'], alts: [photo(1, ravi)], at: 0 },
  })
  const layers = { v: 1 as const, rows: ['r'], cut: [], parts: [] }
  const saved = withAiBrolls(layers, all, id => id === 'b') as typeof layers & { aiBrolls: Record<string, unknown> }
  assert.deepEqual(Object.keys(saved.aiBrolls), ['b'])
  assert.deepEqual(saved.rows, ['r'])
  assert.equal(withAiBrolls(layers, all, () => false), layers)
  assert.equal(withAiBrolls(null, {}, () => true), null)
  // (no note yet: an empty one is made to carry them)
  assert.deepEqual(Object.keys((withAiBrolls(null, all, () => true) as { aiBrolls: object }).aiBrolls), ['a', 'b'])
})

test('credits: the photos shown, each once, in time order — not videos, not photos taken out or hidden', () => {
  const sita = 'Sita · CC BY 4.0 · Wikimedia Commons'
  const all = cleanAiBrolls({
    late: { kind: 'photo', start_ms: 20000, end_ms: 22000, said: 's', queries: ['q'], alts: [photo(1, ravi)], at: 0 },
    early: { kind: 'photo', start_ms: 3000, end_ms: 5000, said: 's', queries: ['q'], alts: [photo(2, sita)], at: 0 },
    again: { kind: 'photo', start_ms: 30000, end_ms: 32000, said: 's', queries: ['q'], alts: [photo(1, ravi)], at: 0 },
    gone: { kind: 'photo', start_ms: 40000, end_ms: 42000, said: 's', queries: ['q'], alts: [photo(3, 'X · CC0 · Wikimedia Commons')], at: 0 },
    vid: { kind: 'video', start_ms: 50000, end_ms: 52000, said: 's', queries: ['q'], alts: [video], at: 0 },
  })
  assert.deepEqual(aiBrollCredits(all, id => id !== 'gone'), [`Photo: ${sita}`, `Photo: ${ravi}`])
})

test('Unsplash photos and Coverr videos are kept (2026-12-15); look-alikes from other hosts are not', () => {
  const unsplash = {
    ref: 'unsplash:abc123', provider: 'unsplash', kind: 'photo', title: 'busy market, india', preview: '',
    thumb: 'https://images.unsplash.com/photo-1?w=360&h=640&fit=crop', url: 'https://images.unsplash.com/photo-1?w=1080&h=1920&fit=crop',
    width: 1080, height: 1920, duration: 0, credit: 'Ravi Kumar · Unsplash',
  }
  const coverr = {
    ref: 'coverr:BVPUk4kX6w', provider: 'coverr', title: 'Indian pedestrians, indian, street', thumb: 'https://cdn.coverr.co/v/t.jpg',
    preview: 'https://cdn.coverr.co/v/p.mp4', url: 'https://cdn.coverr.co/v/d.mp4', width: 1920, height: 1080, duration: 16,
  }
  const b = (alts: unknown[]) => ({ start_ms: 3000, end_ms: 5000, said: 'x', queries: ['indian market'], alts, at: 0 })
  const kept = cleanAiBrolls({ s1: b([unsplash, coverr]) }).s1
  assert.deepEqual(kept.alts.map(a => a.ref), ['unsplash:abc123', 'coverr:BVPUk4kX6w'])
  assert.equal(kept.alts[0].kind, 'photo')
  assert.equal(kept.alts[0].credit, 'Ravi Kumar · Unsplash')
  // an "Unsplash" photo served from somewhere else, or with a strange id, is left out
  const bad = cleanAiBrolls({ s1: b([{ ...unsplash, url: 'https://evil.example/x.jpg' }, { ...unsplash, ref: 'unsplash:../x' }]) })
  assert.deepEqual(bad, {})
})

test('the editor puts an AI B-roll on the same slice as Make my clips (brollPick verticalView)', async () => {
  const { brollView } = await import('./aiBrolls')
  const { verticalView } = await import('@/server/services/brollPick')
  for (const [w, h, fx] of [[1920, 1080, 0.5], [1920, 1080, 0.1], [1920, 1080, 0.93], [1280, 720, 0.3], [1080, 1920, 0.2], [3840, 2160, null], [0, 0, 0.5]] as const) {
    assert.deepEqual(brollView(w, h, fx), verticalView(w, h, fx), `${w}x${h} at ${fx}`)
  }
  assert.deepEqual(brollView(1920, 1080, 0.1), { x: 0, y: 0, w: 0.3164, h: 1 })
})

test('AI-enhanced B-roll (2026-12-16): a library photo shown as a zooming shot is credited, Unsplash too; an AI picture has no credit', () => {
  const unsplash = {
    ref: 'unsplash:abc123', provider: 'unsplash', kind: 'photo', title: 'rupee notes', preview: '',
    thumb: 'https://images.unsplash.com/photo-1?w=360&h=640&fit=crop', url: 'https://images.unsplash.com/photo-1?w=1080&h=1920&fit=crop',
    width: 1080, height: 1920, duration: 0, credit: 'Ravi Kumar · Unsplash',
  }
  const all = cleanAiBrolls({
    zoom: { kind: 'video', start_ms: 3000, end_ms: 5500, said: 's', queries: ['rupee notes'], alts: [unsplash], at: 0 },
    ai: { kind: 'video', start_ms: 8000, end_ms: 10500, said: 's', queries: ['a worried man at home'], alts: [], at: 0 },
    hiddenZoom: { kind: 'video', start_ms: 12000, end_ms: 14000, said: 's', queries: ['q'], alts: [photo(4, 'Y · CC0 · Wikimedia Commons')], at: 0 },
  })
  assert.deepEqual(aiBrollCredits(all, id => id !== 'hiddenZoom'), ['Photo: Ravi Kumar · Unsplash'])
})

test('Agentic B-roll (2026-12-28): an AI picture is a candidate of its own, and each shot keeps why it is there', () => {
  const id = '0b7a4c1e-5f2d-4c3a-9e8b-1a2b3c4d5e6f'
  const kept = cleanAiBrolls({
    shot: {
      kind: 'video', start_ms: 3000, end_ms: 5500, said: 's', queries: ['q'], at: 0,
      alts: [{ ref: `ai:${id}`, provider: 'ai', title: 'a man walking out of a kirana shop', thumb: '', preview: '', url: '', width: 1080, height: 1920, duration: 2.5 },
        { ref: 'ai:../../etc', provider: 'ai', title: 'x' }],
      idea: 'customers give up waiting', feeling: 'frustration', why: 'the phone needs a screen', shot_kind: 'person_situation',
      options: ['a', 'b', 'c', 'd'], subject: 'customer leaving shop', source: 'ai picture', prompt: 'p', extra: 'dropped',
    },
    odd: { kind: 'video', start_ms: 1, end_ms: 2, said: 's', queries: [], at: 0, alts: [{ ref: `ai:${id}`, provider: 'ai', title: 't' }], source: 'magic' },
  })
  assert.deepEqual(kept.shot.alts.map(a => a.ref), [`ai:${id}`], 'a bad AI ref is left out')
  assert.equal(kept.shot.alts[0].provider, 'ai')
  assert.equal(kept.shot.idea, 'customers give up waiting')
  assert.deepEqual(kept.shot.options, ['a', 'b', 'c'])
  assert.equal(kept.shot.source, 'ai picture')
  assert.equal((kept.shot as unknown as Record<string, unknown>).extra, undefined)
  assert.equal(kept.odd.source, undefined, 'an unknown source is left out')
  assert.ok(isAiAlt(kept.shot.alts[0]))
  assert.deepEqual(aiBrollCredits(kept, () => true), [], 'an AI picture has no credit')
})

test('the AI label: put in once, after the text and before the photo credits; taken out cleanly', () => {
  assert.equal(withAiLabel('', true), AI_LABEL)
  assert.equal(withAiLabel('Great tips #money', true), `Great tips #money\n\n${AI_LABEL}`)
  const withCredit = 'Great tips\n\nPhoto: Ravi Kumar · Unsplash'
  const on = withAiLabel(withCredit, true)
  assert.equal(on, `Great tips\n\n${AI_LABEL}\n\nPhoto: Ravi Kumar · Unsplash`)
  assert.equal(withAiLabel(on, true), on, 'never doubled')
  assert.ok(hasAiLabel(on))
  assert.equal(withAiLabel(on, false), withCredit)
  assert.equal(withAiLabel(null, false), '')
  assert.ok(isAiPicture({ source: 'ai picture', alts: [], at: 0 }))
  assert.ok(!isAiPicture({ alts: [{ ref: 'pixabay:1' } as never], at: 0 }))
})

test('a shot\'s size is kept (half, attached); anything else is full', async () => {
  const { cleanAiBrolls } = await import('./aiBrolls')
  const base = { kind: 'video', start_ms: 4000, end_ms: 6500, said: 's', queries: ['q'], alts: [photo(1, 'x')], at: 0 }
  const id = '11111111-1111-4111-8111-111111111111'
  assert.equal(cleanAiBrolls({ [id]: { ...base, format: 'half' } })[id]?.format, 'half')
  assert.equal(cleanAiBrolls({ [id]: { ...base, format: 'attached' } })[id]?.format, 'attached')
  assert.equal(cleanAiBrolls({ [id]: { ...base, format: 'giant' } })[id]?.format, undefined)
})

test('a credit\'s licence page; the credits to copy, each once with its licence', async () => {
  const { licenceLink, creditsToCopy } = await import('./aiBrolls')
  assert.equal(licenceLink('Ravi · CC BY 4.0 · Wikimedia Commons'), 'https://creativecommons.org/licenses/by/4.0/')
  assert.equal(licenceLink('Ravi · CC BY-SA 3.0 · Wikimedia Commons'), 'https://creativecommons.org/licenses/by-sa/3.0/')
  assert.equal(licenceLink('Ravi · CC BY 2 · Wikimedia Commons'), 'https://creativecommons.org/licenses/by/2.0/')
  assert.equal(licenceLink('Ravi · CC0 · Wikimedia Commons'), 'https://creativecommons.org/publicdomain/zero/1.0/')
  assert.equal(licenceLink('Public domain · Wikimedia Commons'), 'https://creativecommons.org/publicdomain/mark/1.0/')
  assert.equal(licenceLink('Ravi Kumar · Unsplash'), null)
  assert.equal(creditsToCopy(['Ravi · CC BY 4.0 · Wikimedia Commons', 'Ravi · CC BY 4.0 · Wikimedia Commons', 'Sita · Unsplash']),
    'Photo: Ravi · CC BY 4.0 · Wikimedia Commons (https://creativecommons.org/licenses/by/4.0/)\nPhoto: Sita · Unsplash')
})

test('a graphic row (drawn, not picked) is kept with no options; any other row still needs them', () => {
  const pop = { kind: 'video', start_ms: 4000, end_ms: 6500, said: 'నెలకి 50,000', queries: ['counter'], alts: [], at: 0, source: 'graphic', format: 'pop', shot_kind: 'graphic' }
  const g = cleanAiBroll(pop)
  assert.ok(g)
  assert.equal(g!.format, 'pop')
  assert.equal(g!.source, 'graphic')
  assert.deepEqual(g!.alts, [])
  assert.equal(cleanAiBroll({ ...pop, source: 'ai picture' }), null, 'a picture row with no options is not kept')
  assert.equal(cleanAiBroll({ ...pop, at: 1 }), null)
  assert.equal(cleanAiBroll({ ...pop, format: 'giant' })!.format, undefined)
})
