// The Hook panel draws a weak clip's hook: a note beside it, never a question (components/editor/HookPanel.tsx)
// Run: npx tsx --test src/components/editor/HookPanel.test.tsx
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { HookPanel, keepHooks, type HookItem } from './HookPanel'

const NOTE = 'This clip has no strong moment, so this is the best we found.'
const none = () => {}
const base: HookItem = { id: 'h', kind: 'make', status: 'ready', progress: 100, user_message: null, mood: 'story', style: 'burst', hook_video_id: 'v', duration_ms: 3000, url: 'http://x/v.mp4', transition: null, choices_left: 2 }
const draw = (more: Partial<HookItem>) => {
  keepHooks('c', { enabled: true, hooks: [{ ...base, ...more }], prices: { make: 5, redo: 1 }, captions: 'ok', silent_ok: true })
  return renderToStaticMarkup(<HookPanel clipId="c" clipMs={30000} inClipVideoId={null} onCreditsChanged={none} onReady={none} onUse={none} onRemove={none} />).replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
}

test('the best of a weak clip has its note beside it, and Try another; a strong hook has no note', () => {
  const weak = draw({ user_message: NOTE })
  assert.ok(weak.includes(NOTE)); assert.match(weak, /Try another/); assert.doesNotMatch(weak, /Make it anyway/)
  assert.doesNotMatch(draw({}), /no strong moment/)
  const last = draw({ user_message: NOTE, choices_left: 0 }); assert.doesNotMatch(last, /Only one strong moment/); assert.match(last, /no other hook to try/)
})

test('while a weak clip is gone through a second time the panel says so', () => {
  const going = { status: 'running' as const, url: null, hook_video_id: null, progress: 66 }
  assert.match(draw({ ...going, user_message: 'Looking closer at your clip' }), /Looking closer at your clip… 66%/)
  assert.match(draw(going), /Finding the best moment… 66%/)
})

test('a later start that is the best there is does not offer a hook that was already looked for', () => {
  const later = { url: null, hook_video_id: null, start_later: { cut_ms: 2000, first_words: 'so' } }
  assert.doesNotMatch(draw({ ...later, user_message: NOTE }), /Make a hook anyway/); assert.match(draw(later), /Make a hook anyway/)
})

test('an old row with the question still shows it, with its two answers', () => {
  const t = draw({ status: 'none', url: null, hook_video_id: null, asks: true, user_message: 'Few exciting moments. Make one anyway?' })
  assert.match(t, /Few exciting moments/); assert.match(t, /Make it anyway/); assert.match(t, /Leave my clip as it is/)
})
