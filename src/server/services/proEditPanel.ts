// "Edit video" for a Pro edit reel, and for a voiceover, a vlog, a dance and a tutorial (REEL_PANEL=on): what the page is given, and what it may send back. The worker saved panel.json beside the
// finished reel (its lib/reelPanel.ts); a save is one more job of the same chat, `panel` in its payload, and makes a new version. The worker checks it all again.
import { GetObjectCommand } from '@aws-sdk/client-s3'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { changesOf, firstDraft, laid, longestOf, sameDraft, wrongIn, type Draft, type DraftCut, type DraftTitle, type ReelPanel } from '@/app/pro-edit/reelCuts'
import { isCamera, isYou, kindOf, mostCuts } from '@/app/pro-edit/reelKinds'
import { EFFECTS, SPEEDS, WAYS } from '@/app/pro-edit/reelFx'
import { addVersion, fail, guardFor, languageOf, sign, thread } from './proEditChat'
import { reelPanelOn, songFor } from './proEdit'
import { checkedSong } from './talkSong'

export interface PanelOpen {
  edit_id: string
  /** The version whose reel this is: the same for one that changed nothing */ of: string
  panel: ReelPanel
  video_url: string | null; song_url: string | null
  /** By name: the songs it could have, to be heard */ songs: Record<string, string | null>; /** A song of theirs can be sent */ own_song: boolean
  /** By clip. Null: deleted since */ clips: Record<string, string | null>
  /** By moment: its picture, for those the worker took one of */ pictures: Record<string, string | null>
}
type Row = { id?: unknown; status?: unknown; result?: unknown; video_ids?: unknown; video_id?: unknown }
const read = async <T>(key: string): Promise<T | null> => { const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key })).catch(() => null), text = await obj?.Body?.transformToString().catch(() => null); try { return text ? JSON.parse(text) as T : null } catch { return null } }
async function saved(rows: Row[], editId: string): Promise<{ of: string; panel: ReelPanel; edit: Row }> {
  if (!reelPanelOn()) fail('Not found', 404)
  const edit = rows.find(r => r.id === editId), res = (edit?.result ?? {}) as { panel?: boolean; state_of?: string }
  if (!edit || edit.status !== 'done') fail('Not found', 404)
  if (!res.panel) fail('This reel was made before it could be edited here. Ask for one change in the chat: the new version can be.', 409)
  const of = res.state_of ?? editId, panel = await read<ReelPanel>(`pro_edits/${of}/panel.json`)
  if (!panel?.cuts?.length) fail('This reel could not be opened. Try again in a minute.', 409)
  return { of, panel: panel!, edit: edit! }
}
const mine = (userId: string, ids: string[]) => sql<{ id: string; storage_path: string | null; proxy_path: string | null }[]>`SELECT id, storage_path, to_jsonb(videos)->>'proxy_path' AS proxy_path FROM videos WHERE id = ANY(${ids}) AND user_id = ${userId}`

export async function getPanel(userId: string, chatId: string, editId: string): Promise<PanelOpen> {
  await guardFor(userId)
  const { of, panel, edit } = await saved(await thread(userId, chatId), editId), rec = panel.song?.clip, ids = [...new Set([...Object.keys(panel.clips), ...(rec ? [rec] : [])])]
  const [videos, row] = await Promise.all([mine(userId, ids), read<{ cards?: { window: string; picture?: string | null }[]; spare?: { window: string; picture?: string | null }[] }>(`pro_edits/${of}/cards.json`)])
  const links = await Promise.all(ids.map(async id => { const v = videos.find(v => v.id === id); return [id, v ? await sign(v.proxy_path || v.storage_path) : null] as const }))
  const pictures = await Promise.all([...(row?.cards ?? []), ...(row?.spare ?? [])].filter(c => c.picture).map(async c => [c.window, await sign(c.picture)] as const))
  return { edit_id: editId, of, panel, video_url: await sign((edit.result as { final_key?: string }).final_key), song_url: rec ? links.find(([id]) => id === rec)![1] : await sign(panel.song?.key), songs: Object.fromEntries(await Promise.all((panel.songs ?? []).map(async s => [s.name, await sign(s.key)] as const))), own_song: !!panel.songs && songFor('montage'), clips: Object.fromEntries(links), pictures: Object.fromEntries(pictures) }
}

const BAD = 'Your changes could not be read. Load the page again.'
const whole = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? v as number : fail(BAD, 400)
const words = (v: unknown) => [...String(v ?? '').replace(/[\s\p{Cc}\p{Cs}]+/gu, ' ').trim()].slice(0, 60).join('')
const songIn = (v: unknown, p: ReelPanel): Pick<Draft['song'], 'use'> => {
  const u = (v ?? {}) as { own?: unknown; key?: unknown; name?: unknown }
  if (!v || !p.songs || !p.song) return {}
  if (u.own === true) return songFor('montage') && typeof u.key === 'string' ? { use: { own: true, key: u.key, name: words(u.name) || 'Your song' } } : fail(BAD, 400)
  return u.name === p.song.name ? {} : p.songs.some(s => s.name === u.name) ? { use: { name: u.name as string } } : fail(BAD, 400)
}
/** The way in and the effects, where this reel's worker knows them */
function effectsIn(c: Record<string, unknown>, p: ReelPanel): Pick<DraftCut, 'enter' | 'fx'> {
  const own = p.cuts[c.n as number]
  if (!own.enter) return {}
  const fx = Array.isArray(c.fx) ? [...new Set(c.fx as unknown[])].filter((x): x is string => EFFECTS.includes(x as string) || !!own.fx?.some(f => f.id === x)) : null
  return { ...(WAYS.some(([w]) => w === c.enter) && c.enter !== own.enter ? { enter: c.enter as string } : {}), ...(fx ? { fx } : {}) }
}
/** What a cut may show: its own film, a free moment, and where these stand by themselves the speaker or a camera (wrongIn says why one cannot) */
const canShow = (c: DraftCut, p: ReelPanel) => c.window === p.cuts[c.n].window || isYou(p, c) && c.window === 'face' || p.moments.some(m => m.window === c.window && (!m.lock || isCamera(p, c)))
/** Only what the page can send, in its limits and about this reel */
export function cleanDraft(v: unknown, p: ReelPanel): Draft {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>, list = (x: unknown): Record<string, unknown>[] => Array.isArray(x) ? x : [], kind = kindOf(p), music = kind === 'music', most = mostCuts(p)
  const cuts = list(o.cuts).slice(0, most + 1).map((c): DraftCut => ({ n: whole(c?.n, 0, p.cuts.length - 1), window: String(c?.window ?? ''), skip: whole(c?.skip, -9000, 9000), frames: whole(c?.frames, 6, longestOf(p)), slide_ms: whole(c?.slide_ms, -4e7, 4e7), ...(!music ? {} : { ...effectsIn(c, p), ...(SPEEDS.includes(c?.speed as number) && Object.values(p.clips).some(x => x.fps) ? { speed: c.speed as number } : {}), ...(p.looks && c?.look && (c.look === 'reel' || p.looks.slice(p.looks.indexOf('auto') + 1).includes(c.look as string)) ? { look: c.look as string } : {}) }) }))
  if (!cuts.length || cuts.length > most || music && new Set(cuts.map(c => c.n)).size < cuts.length || cuts.some(c => !canShow(c, p))) fail(BAD, 400)
  const was = firstDraft(p), sent = list(o.titles), title = (t: Record<string, unknown> | undefined, now: DraftTitle): DraftTitle => !t ? now : kind === 'steps' ? { ...now, on: t.on === true, text: words(t.text) || now.text } : { n: now.n, on: t.on === true, text: words(t.text) || now.text, kicker: words(t.kicker), font: p.fonts.includes(t.font as string) ? t.font as string : now.font, color: /^#[0-9a-f]{6}$/i.test(String(t.color)) ? String(t.color).toUpperCase() : now.color, spot: (['high', 'mid', 'low'] as const).find(s => s === t.spot) ?? now.spot }
  const fresh = !(music || kind === 'dance') ? undefined : sent.find(t => t?.n === null && t.on === true && words(t.text)), end = o.end as Record<string, unknown> | null | undefined, song = (o.song ?? {}) as Record<string, unknown>
  return {
    cuts, from_ms: whole(o.from_ms, 0, 4e6), titles: [...was.titles.map(t => title(sent.find(s => s?.n === t.n), t)), ...(fresh && !p.titles.some(t => t.kind === 'opening') ? [title(fresh, { n: null, on: true, text: '', kicker: '', font: null, color: null, spot: 'low' })] : [])],
    end: was.end && { on: end?.on === true, text: words(end?.text) || was.end.text }, song: kind === 'dance' ? was.song : { on: p.song ? song.on === true : was.song.on, db: whole(song.db, -10, 10), ...(music ? songIn(song.use, p) : {}) }, ...(music && p.looks?.includes(o.look as string) && o.look !== p.look ? { look: o.look as string } : {}),
  }
}

/** The reel as the creator set it: a new version, made from this one */
export async function sendPanel(userId: string, chatId: string, editId: string, draft: unknown): Promise<{ id: string }> {
  await guardFor(userId)
  if (!reelPanelOn()) fail('Not found', 404)
  const rows = await thread(userId, chatId) as Row[], busy = 'A new version is being made now. Wait for it to finish, then save your changes.'
  const last = [...rows].reverse().find(r => r.status === 'done')
  if (rows.some(r => r.status === 'queued' || r.status === 'running')) fail(busy, 409)
  if (last && last.id !== editId && rows.some(r => r.id === editId)) fail('The reel has changed since you opened it. Close this and open the newest version.', 409)
  const { panel, edit } = await saved(rows, editId), now = cleanDraft(draft, panel)
  if (sameDraft(now, firstDraft(panel))) fail('Nothing was changed.', 400)
  const wrong = wrongIn(panel, now)
  if (wrong) fail(wrong, 400)
  const seen = laid(panel, now).flatMap(c => c.views?.map(v => v.clip) ?? [c.clip]), heard = [...(panel.voice?.parts.map(v => v.clip) ?? []), ...(panel.song?.clip ? [panel.song.clip] : [])], used = [...new Set([...seen, ...heard])], have = await mine(userId, used)
  if (heard.some(id => !have.some(v => v.id === id))) fail(`The clip with ${panel.song?.clip ? 'the recording' : 'the voice'} was deleted, so this one cannot be made again. The video you have stays.`, 409)
  if (have.length < used.length) fail('A clip in this reel was deleted. Take out its shots, or put another moment in their place.', 409)
  // (their upload, and there: checked as one sent in the chat is)
  const song = now.song.use?.own ? await checkedSong(userId, now.song.use) : null
  const ids = (Array.isArray(edit.video_ids) && edit.video_ids.length ? edit.video_ids : [edit.video_id]) as string[], style = `Edited by hand: ${changesOf(panel, now).join(', ')}`
  return { id: await addVersion(userId, chatId, busy, { ids, prompt: style, parent: editId }, { language: await languageOf(ids[0]), style, ...(song ? { song_key: song.key, song_name: song.name, panel: { ...now, song: { on: true, db: now.song.db, use: { own: true } } } } : { panel: now }) }) }
}
