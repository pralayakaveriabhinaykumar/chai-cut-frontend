'use client'

// Pro edit as a chat (like ChatGPT): send videos and a prompt, get the edit back; ask for a change in the next
// message, or change it by hand in the edit screen (EditStudio). The chats are listed on the left.
import { handEditsNote } from '@/modules/editor/proSimple'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useVideoUpload, uploadPace } from '@/modules/upload/useVideoUpload'
import { VOICE_EXTENSIONS } from '@/lib/shared/constants'
import { sortPicked, tooMany } from '@/modules/upload/pickedFiles'
import { useUploadQueue } from '@/modules/upload/useUploadQueue'
import { SentTakes, TakesList } from './TakesList'
import { EditStudio } from './EditStudio'
import { ReelStudio } from './ReelStudio'
import { ProgressCard } from './ProgressCard'
import { BriefCard } from './BriefCard'
import { WhoAsked } from './WhoQuestion'
import { ShotCards } from './ShotCards'
import { SongPicker, useSong } from './SongPicker'
import { songWaits, type SongDesk } from './MusicPart'
import type { Place } from './shotRow'
import type { ChatBrief, ChatMessage } from '@/server/services/proEditChat'
import './pro-edit.css'
import { ClashChoice, TalkCards } from './TalkCards'
import './talk-cards.css'
import './plan-more.css'
import './wide.css'
import { ShapeChoice } from './ShapeChoice'
import { useFootage } from './useFootage'
import { RefSong } from './RefSong'
import { VideoAsSong } from './AddReel'
import { hasSound } from './refSays'
import './ref-song.css'
import { Asides, NextUp, takeAlong, takenAlong } from './NextUp'
import type { NextUp as Next } from '@/server/services/proEditMore'
import './chat-more.css'
import './music-part.css'
import './highlight.css'
import './same-shot.css'
import './who.css'
import { MOST, NEAR, count, lengthOf, phoneIn, tooLong } from './message'

type Chat = { id: string; title: string; created_at: string; status: string; edits: number }
type Video = { id: string; title: string | null; duration_ms: number | null; created_at: string; status: string; words_ready: boolean; thumb_url: string | null; sound?: true }
type Message = {
  talk_cards?: ChatMessage['talk_cards']; clash?: ChatMessage['clash'];
  id: string; parent_id: string | null; prompt: string | null; takes: { id: string; title: string | null }[]
  kind?: ChatMessage['kind']; status: 'queued' | 'running' | 'done' | 'failed' | 'asking'; briefing?: boolean; plan_said?: string[]; asides?: ChatMessage['asides']; replanning?: boolean; round?: number; brief?: ChatBrief | null; answered?: string[]; progress: number; stage: string | null; error: string | null; created_at: string
  song?: ChatMessage['song']; reference_name?: string | null; history?: { text: string; at: string }[]; stage_at?: string | null; source_s?: number
  video_url?: string | null; reply?: string | null; why?: { label: string; text: string }[]; which?: { what: string; url: string | null }[]; who?: true; clip_id?: string | null; changeable?: boolean; saving?: boolean; editable?: boolean; panel?: true; wide?: boolean; cards?: boolean; cards_refused?: string | null; cards_sent?: Place[] | null; length_s?: number | null; seconds?: number | null; look?: string | null
}

const START_EXAMPLES = [
  'Premium agency ad: bold, fast, confident',
  'Make a 30-second reel with the best lines',
  'Calm and cinematic, few graphics',
  'Clean tech explainer that shows how it works',
]
const CHANGE_EXAMPLES = ['Make the captions yellow', 'Make it shorter, about 30 seconds', 'Less graphics, more of me', 'Use a brighter look']
/** Only what that kind of reel can have: no captions where nobody speaks, no “me” where nobody is seen talking, no other song over their own recording */
const REEL_CHANGE_EXAMPLES: Record<NonNullable<ChatMessage['kind']>, string[]> = {
  music: ['Make it faster', 'Another song', 'Make it 20 seconds', 'Warmer colours'],
  voice: ['Make the captions yellow', 'Another song', 'Change the pictures sooner', 'No music'],
  vlog: ['Make the captions yellow', 'Make it shorter, about 30 seconds', 'Another song', 'No music'],
  dance: ['Make it 15 seconds', 'Cut faster', 'Warmer colours', 'No titles'],
  tutorial: ['Another song', 'Make the captions yellow', 'No music'],
}

type Contact = { phone: string; handle: string; website: string }
/** What the worker finds in a prompt by itself (jobs/pro_edit.ts contactOf): shown under the box so the creator sees it */
function contactInPrompt(text: string): Partial<Contact> {
  const out: Partial<Contact> = {}
  const phone = (text.match(/\+?\d[\d\s-]{6,18}\d/g) ?? []).find(m => { const n = m.replace(/\D/g, '').length; return n >= 8 && n <= 13 })
  if (phone) out.phone = phone.trim()
  const handle = text.match(/(?<![\w.])@[A-Za-z0-9_.]{2,30}/)?.[0]
  if (handle) out.handle = handle.replace(/\.+$/, '')
  const site = text.match(/(?<![@\w.])(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|co|io|app|org|net|shop|store|me|ai)(?:\/[^\s,)]*)?/i)?.[0]
  if (site) out.website = site.replace(/^https?:\/\//i, '').replace(/[.,]+$/, '')
  return out
}

const mins = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const dur = (ms: number | null) => (ms ? mins(ms) : '')

export function ProEditChat({ chatId, preselect }: { chatId: string | null; preselect?: string | null }) {
  const router = useRouter()
  const [chats, setChats] = useState<Chat[]>([])
  const [videos, setVideos] = useState<Video[]>([])
  const [messages, setMessages] = useState<Message[] | null>(chatId ? null : [])
  // (the server's CHAT_MORE on: they can write while something is made; next: what waits for the video)
  const [more, setMore] = useState(false)
  const [next, setNext] = useState<Next[]>([])
  const tapped = useRef<object | null>(null)
  const [attached, setAttached] = useState<string[]>(preselect ? [preselect] : [])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // (after a change is sent: what happens to the edits made in the editor — spec 008 stage 7)
  const [handNote, setHandNote] = useState<string | null>(null)
  const [picker, setPicker] = useState(false)
  // (the server's VOICEOVER on: a sound file may come with the clips, and tens of them)
  const [voiceover, setVoiceover] = useState<{ most: number } | null>(null)
  // (the server's CLIPS_60 on: up to so many clips for any edit, uploaded as one round)
  const [clips, setClips] = useState<{ most: number } | null>(null)
  // (the server's PRO_EDIT_MAX_MINUTES: how much footage a new edit takes; null = no limit)
  const [maxMin, setMaxMin] = useState<number | null>(null)
  const aheadRef = useRef(false)
  // (the server's TALK_SONG on: they may add their own song)
  // (null: not known yet, and nothing pasted meanwhile is cut)
  const [long, setLong] = useState<boolean | null>(null)
  const [songOn, setSongOn] = useState(false), [reelSong, setReelSong] = useState(false)
  // (the server's PRO_WIDE on: null = not offered)
  const [shape, setShape] = useState<'upright' | 'wide' | null>(null)
  const { song, upload: songUp } = useSong(chatId)
  const [sideOpen, setSideOpen] = useState(false)
  const [contactOpen, setContactOpen] = useState(false)
  const [contact, setContact] = useState<Contact>({ phone: '', handle: '', website: '' })
  const [editing, setEditing] = useState<string | null>(null)
  // the style reference reel (one): uploaded straight to storage, no reading, no credits
  const [ref, setRef] = useState<{ name: string; key?: string; pct: number; error?: string; /** Is its song used? Not there: not said */ song?: boolean; silent?: true } | null>(null)
  // (the server's REF_FOLLOW on: they are asked about its song)
  const [refAsks, setRefAsks] = useState(false)
  /** A video chosen as the song: a reel to copy, or only its song? */
  const [asSong, setAsSong] = useState<File | null>(null)
  const refInput = useRef<HTMLInputElement>(null)
  const refXhr = useRef<XMLHttpRequest | null>(null)
  async function pickReference(file: File | undefined, song?: true) {
    if (!file) return
    setPicker(false); setError(null)
    if (!file.type.startsWith('video/')) { setError('Choose a video for the reference.'); return }
    refXhr.current?.abort()
    setRef({ name: file.name, pct: 0, ...(song ? { song } : {}) })
    if (refAsks) void hasSound(file).then(on => { if (on === false) setRef(v => v && v.name === file.name ? { ...v, silent: true } : v) })
    const r = await fetch('/api/pro-edit/reference', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, type: file.type, size: file.size }) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setRef({ name: file.name, pct: 0, error: d.error ?? 'Could not add the reference.' }); return }
    const xhr = new XMLHttpRequest(); refXhr.current = xhr
    xhr.open('PUT', d.url); xhr.setRequestHeader('Content-Type', file.type)
    xhr.upload.onprogress = e => { if (e.lengthComputable) setRef(v => v && v.name === file.name ? { ...v, pct: Math.round(e.loaded / e.total * 100) } : v) }
    xhr.onload = () => setRef(v => v && v.name === file.name ? (xhr.status < 300 ? { ...v, key: d.key, pct: 100 } : { ...v, error: 'Upload failed. Try again.' }) : v)
    xhr.onerror = () => setRef(v => v && v.name === file.name ? { ...v, error: 'Upload failed. Try again.' } : v)
    xhr.send(file)
  }
  const refBusy = !!ref && !ref.key && !ref.error
  const [, tick] = useState(0)
  const endRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const queueRef = useRef<File[]>([])

  const loadList = useCallback(async () => {
    const r = await fetch('/api/pro-edit').then(x => (x.ok ? x.json() : null)).catch(() => null)
    if (r) { setChats(r.chats); setVideos(r.videos); setVoiceover(r.voiceover ?? null); setClips(r.clips ?? null); setMaxMin(r.max_minutes ?? null); aheadRef.current = !!r.ahead; setSongOn(!!r.song); setReelSong(!!r.reel_song); setLong(!!r.long); setRefAsks(!!r.ref_song); setShape(s => (r.wide ? s ?? 'upright' : null)); if (!r.long) setText(t => t.slice(0, 800)) }
  }, [])
  const loadChat = useCallback(async () => {
    if (!chatId) return
    const r = await fetch(`/api/pro-edit/${chatId}`).then(x => (x.ok ? x.json() : null)).catch(() => null)
    if (r) { setMessages(r.messages); setMore(!!r.more); setNext(r.next ?? []) }
    else setError('This chat was not found.')
  }, [chatId])

  useEffect(() => { loadList() }, [loadList])
  useEffect(() => { loadChat() }, [loadChat])
  // (words and clips brought from an edit that could not be made)
  useEffect(() => {
    if (chatId) return
    const a = takenAlong()
    if (a) { setText(a.text); setAttached(a.takes) }
  }, [chatId])
  const working = !!messages?.some(m => m.status === 'queued' || m.status === 'running')
  // (made, and still being saved for changes: asked again, so the box opens by itself)
  const saving = !working && !!messages?.length && !!messages[messages.length - 1].saving
  // (and what waits is sent by the server: looked for until it is)
  const toCome = next.some(n => !n.held)
  useEffect(() => {
    if (!working && !saving && !toCome) return
    const t = setInterval(() => { loadChat(); tick(n => n + 1) }, 4000)
    return () => clearInterval(t)
  }, [working, saving, toCome, loadChat])
  // (the lines of a talking head edit come a minute after its video: looked for, for five minutes at the most)
  const soon = !working && [...(messages ?? [])].reverse().find(m => m.status === 'done')?.talk_cards === 'soon'
  useEffect(() => {
    if (!soon) return
    let n = 0
    const t = setInterval(() => { if (++n > 75) clearInterval(t); else loadChat() }, 4000)
    return () => clearInterval(t)
  }, [soon, loadChat])
  // (a brief is read from its top)
  useEffect(() => { if (messages?.[messages.length - 1]?.status !== 'asking') endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [messages?.length, messages?.[messages.length - 1]?.status, next.length])
  // (an answer to "wait" is read, under a plan too)
  const asides = messages?.reduce((n, m) => n + (m.asides?.length ?? 0), 0) ?? 0, asidesWere = useRef(0)
  useEffect(() => { if (asides > asidesWere.current && asidesWere.current >= 0) endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); asidesWere.current = messages ? asides : -1 }, [asides, messages])

  // uploads from the chat: each finished file is attached (one after another)
  const upload = useVideoUpload(videoId => {
    const queued = clips && queue.open ? queue.done(videoId) : null
    setAttached(a => queued ? queued(a) : a.includes(videoId) ? a : [...a, videoId])
    // (read while the others upload; whether that works or not is nothing to the creator)
    if (aheadRef.current && !chatId) void fetch('/api/pro-edit/ahead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ video_id: videoId }) }).catch(() => {})
    loadList()
    const next = queueRef.current.shift()
    if (next) setTimeout(() => upload.start(next), 50)
  }, { voice: !!voiceover, proEdit: true })
  const queue = useUploadQueue(upload)
  const footage = useFootage(maxMin, attached, videos, f => clips ? queue.q.items.some(i => i.file === f) : queueRef.current.includes(f) || (upload.state.fileName === f.name && (upload.state.phase === 'uploading' || upload.state.phase === 'finishing')))
  function pickFiles(files: FileList | null) {
    if (!files?.length) return
    const { take: list, skipped } = sortPicked([...files], !!voiceover)
    if (!list.length) { setError(voiceover ? 'Choose video files, or a sound file for the voiceover.' : 'Choose a video file.'); return }
    // (what is not taken is said, never dropped without a word)
    if (clips) {
      const over = tooMany(attached.length + queue.open + list.length, clips.most)
      if (over) { setError(`${over} Nothing was added: pick fewer.`); return }
      setError(skipped.length ? `Left out, not a video${voiceover ? ' or a sound file' : ''}: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ` and ${skipped.length - 5} more` : ''}.` : null)
      setPicker(false)
      queue.add(list); void footage.measure(list)
      return
    }
    if (voiceover) {
      const over = tooMany(attached.length + queueRef.current.length + (uploading ? 1 : 0) + list.length, voiceover.most)
      if (over) { setError(over); return }
      setError(skipped.length ? `Left out, not a video or a sound file: ${skipped.join(', ')}.` : null)
    }
    setPicker(false); void footage.measure(list)
    if (upload.state.phase === 'uploading' || upload.state.phase === 'finishing') { queueRef.current.push(...list); return }
    queueRef.current.push(...list.slice(1))
    upload.start(list[0])
  }
  const uploading = upload.state.phase === 'uploading' || upload.state.phase === 'finishing' || queue.busy
  const waiting = queueRef.current.length

  const isNew = !chatId
  const lastDone = [...(messages ?? [])].reverse().find(m => m.status === 'done')
  const asking = !!messages?.some(m => m.status === 'asking')
  const canChange = !isNew && !working && !!lastDone && lastDone.changeable !== false
  // (the plan is on the screen or being made: what they write goes into it. A video is being made: it is done next)
  const planning = more && !!messages?.some(m => m.status === 'asking' || m.briefing), after = more && !planning && (working || saving), open = isNew || canChange || planning || after
  // (a new edit may turn out to be of any kind; a finished one says what it is, and a talking head has room for their song, a reel with REEL_SONG on)
  // (the plan on the screen has a Music part: the song is added there, and not here as well)
  const onCard = !!messages?.some(m => m.brief?.music)
  const songHere = songOn && !onCard && (isNew || planning || (canChange && (!lastDone?.kind || reelSong))), songBusy = songHere && song?.phase === 'uploading', songReady = songHere && song?.phase === 'ready'

  // (said above the box for as long as it is so)
  const tooMuch = isNew ? footage.says : null

  async function send(prompt = text) {
    if (tooMuch) return
    setError(null); setHandNote(null)
    if (isNew && !attached.length) { setError('Add a video first: upload one, or pick from your videos.'); return }
    const over = isNew && (clips ?? voiceover) ? tooMany(attached.length, (clips ?? voiceover)!.most) : null
    if (over) { setError(over); return }
    // (never sent without a clip they think is in it)
    if (isNew && queue.failed) { setError(`${queue.failed === 1 ? 'One clip' : `${queue.failed} clips`} did not upload. Try again, or go on without.`); return }
    if (!isNew && !prompt.trim() && !songReady) return
    const lengthy = long ? tooLong(prompt) : null
    if (lengthy) { setError(lengthy); return }
    if (songHere && song && !songReady) { setError(songBusy ? 'Your song is still uploading. Wait a moment, then send.' : 'Your song was not added. Try it again, or remove it.'); return }
    if (isNew && asSong) { setError('Say first what your video is for: a reel to copy, or only its song.'); return }
    const wait = onCard ? songWaits(song) : null
    if (wait) { setError(wait); return }
    setSending(true); songUp.sending(true)
    const withSong = songReady ? { song: { key: song!.key, name: song!.name } } : {}
    try {
      const res = await fetch(isNew ? '/api/pro-edit' : `/api/pro-edit/${chatId}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNew ? { takes: attached, prompt, ...(hasContact ? { contact } : {}), ...(ref?.key ? { reference: { key: ref.key, name: ref.name, ...(refAsks && ref.song !== undefined ? { song: ref.song } : {}) } } : {}), ...(shape === 'wide' ? { shape } : {}), ...withSong } : { prompt, ...withSong, ...(planning && tapped.current ? { answers: tapped.current } : {}) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? 'Could not send. Try again.'); if (more && res.status === 409) void loadChat(); return }
      // (a tapped answer leaves what they were typing)
      setText(t => t === prompt ? '' : t)
      // ("wait": a song that is chosen stays here)
      if (!data.waits) songUp.sent()
      if (isNew && data.waits) { setHandNote(data.waits); return }
      if (isNew) { router.push(`/pro-edit/${data.id}`); return }
      setHandNote(handEditsNote(data))
      await loadChat(); loadList()
    } finally { setSending(false); songUp.sending(false) }
  }

  const talkCards = (m: Message) => {
    const sent = (r: object) => { setHandNote(handEditsNote({ kept: false, notKept: [], older: false, ...r })); loadChat(); loadList() }
    if (m.talk_cards === 'soon') return <p className="pe-meta" role="status">In a minute you can change the lines of this video here.</p>
    return m.clash?.length ? <ClashChoice key={m.id} chatId={chatId!} editId={m.id} items={m.clash} onSent={sent} /> : <TalkCards key={m.id} chatId={chatId!} editId={m.id} onSent={sent} />
  }
  const hasContact = !!(contact.phone.trim() || contact.handle.trim() || contact.website.trim())
  const found = useMemo(() => (isNew ? { ...contactInPrompt(text), ...(long ? { phone: phoneIn(text) } : {}) } : {}), [isNew, text, long])
  const shown: Partial<Contact> = {
    ...found, ...(contact.phone.trim() ? { phone: contact.phone.trim() } : {}), ...(contact.handle.trim() ? { handle: `@${contact.handle.trim().replace(/^@+/, '')}` } : {}),
    ...(contact.website.trim() ? { website: contact.website.trim() } : {}),
  }
  const title = (id: string) => videos.find(v => v.id === id)?.title ?? 'Video'
  const chatTitle = isNew ? 'New edit' : chats.find(c => c.id === chatId)?.title ?? 'Pro edit'

  return (
    <div className="pe">
      <aside className={`pe-side${sideOpen ? ' pe-side--open' : ''}`}>
        <div className="pe-side-top">
          <Link href="/dashboard" className="pe-back">← Shortcut</Link>
          <button type="button" className="pe-new" onClick={() => { setSideOpen(false); router.push('/pro-edit') }}>＋ New edit</button>
        </div>
        <div className="pe-side-list">
          {chats.length === 0 && <p className="pe-side-empty">Your edits will show here.</p>}
          {chats.map(c => (
            <Link key={c.id} href={`/pro-edit/${c.id}`} className={`pe-side-item${c.id === chatId ? ' pe-side-item--on' : ''}`} onClick={() => setSideOpen(false)}>
              <span className="pe-side-title">{c.title}</span>
              <span className="pe-side-meta">{c.edits > 1 ? `${c.edits} versions · ` : ''}{new Date(c.created_at).toLocaleDateString()}</span>
            </Link>
          ))}
        </div>
      </aside>

      <main className="pe-main">
        <header className="pe-head">
          <button type="button" className="pe-menu" onClick={() => setSideOpen(o => !o)} aria-label="Chats">☰</button>
          <span className="pe-head-title">✦ {chatTitle}</span>
        </header>

        <div className="pe-scroll pm-reach">
          {isNew ? (
            <div className="pe-hello">
              <h1>What should I make?</h1>
              <p>Send one video or several takes, and say how you want it.{voiceover ? ' Or send your clips with a voiceover, as a sound file, and I lay the shots over what you say.' : ''} Have a reel whose style you love? Add it as a style reference and I edit yours like it.</p>
            </div>
          ) : messages === null ? (
            <div className="pe-hello"><p>Loading…</p></div>
          ) : (
            <div className="pe-thread">
              {messages.map((m, i) => <Turn key={m.id} m={m} tapped={tapped} desk={{ song, upload: songUp, onChanged: loadChat, asksReel: refAsks && !m.reference_name && !m.brief?.ref_song }} folded={!!clips} first={i === 0} onStarted={() => { loadChat(); loadList() }} onAnswer={i === messages.length - 1 && !sending ? send : undefined}
                shots={!working && m.id === lastDone?.id && m.cards ? <ShotCards key={m.id} chatId={chatId!} editId={m.id} refused={m.cards_refused} sent={m.cards_sent} onSent={() => { loadChat(); loadList() }} /> : !working && m.id === lastDone?.id && m.talk_cards ? talkCards(m) : undefined}
                onEdit={!working && m.id === lastDone?.id && (m.editable || m.panel) ? () => setEditing(m.id) : undefined} />)}
              <NextUp chatId={chatId!} items={next} making={working || saving} canSend={working || !!lastDone} onChanged={() => { loadChat(); loadList() }}
                onNew={t => { takeAlong({ text: [messages[0]?.prompt, ...(messages[0]?.plan_said ?? []), t].filter(Boolean).join('\n'), takes: messages[0]?.takes.map(x => x.id) ?? [] }); router.push('/pro-edit') }} />
              <div ref={endRef} />
            </div>
          )}
        </div>

        <div className="pe-compose-wrap">
          {tooMuch && <div className="pe-error" role="alert" data-too-much-footage>{tooMuch}</div>}
          {error && error !== tooMuch && <div className="pe-error">{error}</div>}
          {handNote && <div className="pe-note" role="status" data-hand-note>{handNote}</div>}
          {isNew && !text && !attached.length && (
            <div className="pe-examples">{START_EXAMPLES.map(e => <button key={e} type="button" onClick={() => setText(e)}>{e}</button>)}</div>
          )}
          {canChange && !text && (
            <div className="pe-examples">{(lastDone?.kind ? REEL_CHANGE_EXAMPLES[lastDone.kind] : CHANGE_EXAMPLES).map(e => <button key={e} type="button" onClick={() => setText(e)}>{e}</button>)}</div>
          )}
          <div className="pe-compose">
            {isNew && (attached.length > 0 || uploading || queue.failed > 0 || upload.state.phase === 'failed' || upload.priceAsk || ref) && (
              <div className="pe-attached">
                {clips && <TakesList ids={attached} title={title} onChange={setAttached} up={queue} most={clips.most} price={upload.priceAsk?.credits ?? null} />}
                {!clips && attached.map((id, k) => (
                  <span key={id} className="pe-chip">
                    <span className="pe-chip-n">{k + 1}</span>{title(id)}
                    <button type="button" aria-label="Remove" onClick={() => setAttached(a => a.filter(x => x !== id))}>×</button>
                  </span>
                ))}
                {!clips && uploading && <span className="pe-chip pe-chip--up">⬆ {upload.state.fileName} · {Math.round(upload.state.progress)}%{uploadPace(upload.state) ? ` · ${uploadPace(upload.state)}` : ''}{voiceover && waiting ? ` · ${waiting} more to go` : ''}</span>}
                {!clips && upload.priceAsk && (
                  <span className="pe-chip pe-chip--up">Reading it costs {upload.priceAsk.credits} credits <button type="button" className="pe-chip-ok" onClick={upload.confirmPrice}>OK</button>
                    <button type="button" aria-label="Cancel" onClick={upload.cancel}>×</button></span>
                )}
                {!clips && upload.state.phase === 'failed' && (
                  <span className="pe-chip pe-chip--bad">{upload.state.error}{upload.state.canRetry && <button type="button" className="pe-chip-ok" onClick={upload.retry}>Retry</button>}
                    <button type="button" aria-label="Cancel" onClick={upload.cancel}>×</button></span>
                )}
                {ref && (
                  <span className={`pe-chip pe-chip--ref${ref.error ? ' pe-chip--bad' : ''}`} title="Style reference: your edit is made to look like this reel">
                    <span className="pe-chip-ref">✦ Style</span>{ref.name}{ref.error ? ` · ${ref.error}` : !ref.key ? ` · ${ref.pct}%` : ''}
                    <button type="button" aria-label="Remove the reference" onClick={() => { refXhr.current?.abort(); setRef(null) }}>×</button>
                  </span>
                )}
                {!clips && attached.length > 1 && <span className="pe-attached-note">{attached.length} takes → one edit</span>}
              </div>
            )}
            {isNew && refAsks && ref && !ref.error && <RefSong song={ref.song} onChoose={yes => setRef(v => v && { ...v, song: yes })} prompt={text} own={songHere && !!song && song.phase !== 'failed'} silent={!!ref.silent} canAdd={songHere} locked={sending} />}
            <div className="pe-compose-row">
              {isNew && (
                <div className="pe-plus-wrap">
                  <button type="button" className="pe-plus" onClick={() => setPicker(p => !p)} aria-label="Add videos">＋</button>
                  {picker && (
                    <div className="pe-picker">
                      <button type="button" className="pe-picker-up" onClick={() => fileRef.current?.click()}>⬆ Upload your takes</button>
                      <button type="button" className="pe-picker-ref" onClick={() => refInput.current?.click()}>
                        {refAsks ? '✦ Copy a reel’s style' : '✦ Add a style reference'}<small>{refAsks ? 'Your video is edited like it: its colours, cuts and effects, and its song if you want it' : 'A reel whose look you want — your video is edited like it'}</small>
                      </button>
                      <div className="pe-picker-label">Your videos</div>
                      <div className="pe-picker-list">
                        {videos.length === 0 && <p className="pe-side-empty">No videos yet.</p>}
                        {videos.map(v => {
                          const on = attached.includes(v.id)
                          return (
                            <button key={v.id} type="button" className={`pe-picker-item${on ? ' pe-picker-item--on' : ''}`}
                              onClick={() => { const over = clips && !on ? tooMany(attached.length + queue.open + 1, clips.most) : null; if (over) setError(over); else setAttached(a => (on ? a.filter(x => x !== v.id) : [...a, v.id])) }}>
                              {v.thumb_url ? <img src={v.thumb_url} alt="" /> : <span className="pe-thumb" />}
                              <span className="pe-picker-t">{v.title ?? 'Untitled'}<small>{dur(v.duration_ms)}{v.status !== 'ready' ? ' · preparing' : ''}</small></span>
                              <span className="pe-check">{on ? '✓' : ''}</span>
                            </button>
                          )
                        })}
                      </div>
                      <button type="button" className="pe-picker-done" onClick={() => setPicker(false)}>Done</button>
                    </div>
                  )}
                  <input ref={fileRef} type="file" accept={voiceover ? ['video/*', 'audio/*', ...VOICE_EXTENSIONS].join(',') : 'video/*'} multiple hidden onChange={e => { pickFiles(e.target.files); e.target.value = '' }} />
                  <input ref={refInput} type="file" accept="video/*" hidden onChange={e => { pickReference(e.target.files?.[0]); e.target.value = '' }} />
                </div>
              )}
              <textarea
                className="pe-input" rows={1} value={text} maxLength={long === false ? 800 : undefined}
                placeholder={isNew ? 'Describe the edit you want (optional)…' : planning ? 'Tell me what to change in the plan…' : after ? 'Tell me what to do next…' : working ? 'Working on it…' : asking ? 'Answer above, or go with the plan' : canChange ? 'Ask for a change…' : saving ? 'Saving your edit: ask for a change in a minute…' : lastDone?.cards && !isNew ? 'Change its cards above, or start a new edit' : 'Start a new edit to make another'}
                disabled={!open}
                onChange={e => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(200, e.target.scrollHeight)}px` }}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!sending && !uploading && !refBusy && !songBusy) send() } }}
              />
              <button type="button" className="pe-send" disabled={sending || uploading || refBusy || songBusy || !!tooMuch || (isNew ? !attached.length : !open || (!text.trim() && !songReady))} onClick={() => send()} aria-label="Send">↑</button>
            </div>
            {long && lengthOf(text) >= NEAR && <p className={`pm-count${lengthOf(text) > MOST ? ' pm-count--over' : ''}`} role="status">{count(lengthOf(text))} of {count(MOST)} characters{lengthOf(text) > MOST ? `: make it ${count(lengthOf(text) - MOST)} shorter` : ''}</p>}
            {isNew && asSong && <VideoAsSong name={asSong.name} locked={sending} onCancel={() => setAsSong(null)} onSong={() => { void songUp.pick(asSong); setAsSong(null) }} onCopy={() => { void pickReference(asSong, true); setAsSong(null) }} />}
            {isNew && refAsks && !ref && !asSong && <div className="rs-add"><button type="button" disabled={sending} onClick={() => refInput.current?.click()}>✦ Copy a reel’s style</button><p>Add a reel you like. In a montage I follow its colours, cuts and effects.</p></div>}
            {songHere && !(isNew && asSong) && <SongPicker onVideo={isNew && refAsks && !ref ? setAsSong : undefined} song={song} upload={songUp} locked={sending} talking={!isNew && !planning && !lastDone?.kind} reels={reelSong} isNew={isNew || planning} />}
            {isNew && shape && <ShapeChoice shape={shape} onChoose={setShape} locked={sending} />}
            {isNew && (
              <div className="pe-contact">
                <button type="button" className={`pe-contact-toggle${contactOpen ? ' pe-contact-toggle--on' : ''}`} onClick={() => setContactOpen(o => !o)}>
                  ☎ Contact details{hasContact ? ' · added' : ''} <span aria-hidden>{contactOpen ? '▴' : '▾'}</span>
                </button>
                {!contactOpen && Object.keys(shown).length > 0 && (
                  <span className="pe-contact-found">Shown on screen exactly: {[shown.phone, shown.handle, shown.website].filter(Boolean).join(' · ')}</span>
                )}
                {contactOpen && (
                  <div className="pe-contact-fields">
                    <label><span>Phone / WhatsApp</span>
                      <input inputMode="tel" placeholder={found.phone ?? '+91 98765 43210'} maxLength={24} value={contact.phone}
                        onChange={e => setContact(c => ({ ...c, phone: e.target.value.replace(/[^\d+\s-]/g, '') }))} /></label>
                    <label><span>Instagram</span>
                      <div className="pe-contact-at"><b>@</b><input placeholder={found.handle?.slice(1) ?? 'yourbrand'} maxLength={31} value={contact.handle}
                        onChange={e => setContact(c => ({ ...c, handle: e.target.value.replace(/^@+/, '').replace(/[^A-Za-z0-9_.]/g, '') }))} /></div></label>
                    <label><span>Website</span>
                      <input inputMode="url" placeholder={found.website ?? 'yourbrand.in'} maxLength={60} value={contact.website}
                        onChange={e => setContact(c => ({ ...c, website: e.target.value.replace(/\s/g, '') }))} /></label>
                    <p className="pe-contact-note">Shown exactly as typed on the call-to-action and closing card where you say “call us”, “DM”, “follow”. A number or @handle written in your prompt is picked up too.</p>
                  </div>
                )}
              </div>
            )}
          </div>
          <p className="pe-foot">{isNew ? 'Several videos are edited into one, in this order.' : planning ? asking ? 'Press the button above to start, or tell me what to change.' : 'Nothing is made until you say so.' : after ? 'I do it when this video is ready. You can close this page.' : asking ? 'Your edit starts when you press the button above.' : lastDone?.cards ? canChange ? 'Ask for a change here, or change its shots above.' : 'You can change its cards above, or start a new edit.' : lastDone?.talk_cards === true ? 'Ask for a change here, or change its lines above.' : 'Ask for a change here, or press Edit video to change anything yourself.'}</p>
        </div>
      </main>
      {editing && chatId && (
        lastDone?.id === editing && lastDone.panel
          ? <ReelStudio chatId={chatId} editId={editing} onClose={() => setEditing(null)} onApplied={() => { setEditing(null); loadChat(); loadList() }} />
          : <EditStudio chatId={chatId} editId={editing} onClose={() => setEditing(null)}
          onApplied={() => { setEditing(null); loadChat(); loadList() }} />
      )}
    </div>
  )
}

function Turn({ m, tapped, desk, folded, first, onStarted, onAnswer, onEdit, shots }: { m: Message; /** Many clips are shown a few at first */ folded?: boolean; /** The row of its shots, on the reel that can be changed */ shots?: React.ReactNode; tapped?: React.RefObject<object | null>; desk?: SongDesk; first: boolean; onStarted: () => void; /** The last message only: sends the tapped answer as it is */ onAnswer?: (answer: string) => void; onEdit?: () => void }) {
  const working = m.status === 'queued' || m.status === 'running'
  // (under the plan or the video it was written to, until something newer is above it)
  const below = (a: { below: boolean; after: number }) => a.below && a.after === (m.plan_said?.length ?? 0)
  return (
    <>
      <div className="pe-user">
        <div className="pe-bubble">
          {first && m.takes.length > 0 && (
            folded ? <SentTakes takes={m.takes} /> : <div className="pe-bubble-takes">{m.takes.map((t, k) => <span key={t.id} className="pe-chip pe-chip--small"><span className="pe-chip-n">{k + 1}</span>{t.title ?? 'Video'}</span>)}</div>
          )}
          {m.reference_name && <div className="pe-bubble-ref"><span className="pe-chip-ref">✦ Style</span>{m.reference_name}</div>}
          {m.song?.sent && <div className="pe-bubble-ref"><span className="pe-chip-ref">Song</span>{m.song.sent}</div>}
          <div className={m.prompt?.includes('\n') ? 'pm-lines' : undefined}>{m.prompt || (first ? <i>No prompt: watch it and decide.</i> : '')}</div>
        </div>
      </div>
      {[null, ...(m.plan_said ?? [])].map((t, i) => <Fragment key={i}>
        {t !== null && <div className="pe-user"><div className="pe-bubble"><div className="pm-lines">{t}</div></div></div>}
        <Asides items={m.asides?.filter(a => a.after === i && !below(a))} />
      </Fragment>)}
      <div className="pe-ai">
        <div className="pe-avatar">✦</div>
        <div className="pe-ai-body">
          {m.status === 'asking' && <BriefCard key={m.round ?? 0} chatId={m.id} brief={m.brief ?? null} round={m.round} tapped={tapped} desk={desk} onStarted={onStarted} />}
          {working && m.briefing && (
            <div className="pe-progress" role="status">
              <div className="pe-progress-line"><span className="pe-dot" />{m.replanning ? 'Making a new plan' : 'Watching your clips'}</div>
              <p className="pe-progress-note">{m.replanning ? 'With what you just said. Your clips are not read again, so it is quick.' : 'Next I’ll tell you what I saw and the edit I’d make. Nothing is made until you say so.'}</p>
            </div>
          )}
          {!!m.answered?.length && <p className="pe-meta">You chose: {m.answered.join(' · ')}</p>}
          {working && !m.briefing && (
            <ProgressCard status={m.status as 'queued' | 'running'} stage={m.stage} history={m.history ?? []} createdAt={m.created_at} sourceS={m.source_s ?? 60}
              flow={first ? 'new' : m.prompt?.startsWith('Edited by hand') ? 'manual' : 'change'} reference={m.reference_name} />
          )}
          {m.status === 'failed' && <div className="pe-failed">{m.error}{m.song?.sent ? ' To use your song, add it again when you try again.' : ''}</div>}
          {m.status === 'done' && (
            <>
              {m.reply && <p className={m.kind ? 'pe-reply pe-reply--reel' : 'pe-reply'}>{m.reply}</p>}
              {!m.reply && first && <p className="pe-reply">Here is your edit.</p>}
              {!!m.which?.length && m.who && <WhoAsked which={m.which} onAnswer={onAnswer} />}
              {!!m.which?.length && !m.who && <ol className="br-seen" aria-label="Which shot">{m.which.map((s, i) => <li key={i}>{s.url ? <img src={s.url} alt={s.what} loading="lazy" /> : <span className="br-nopic" />}<p>{i + 1}. {s.what}</p></li>)}</ol>}
              {!!m.which?.length && !m.who && onAnswer && (
                <div className="pe-actions" role="group" aria-label="Your answer">
                  {[...m.which.map((_, i) => String(i + 1)), m.which.length === 2 ? 'Both' : 'All', 'Neither'].map(a => <button key={a} type="button" className="pe-btn pe-btn--edit pe-answer" onClick={() => onAnswer(a)}>{a}</button>)}
                </div>
              )}
              {m.song?.problem && <p className="pe-song-said pe-song-said--bad" data-song-problem>{m.song.problem}</p>}
              {m.song?.playing && <p className="pe-song-said" data-song><span className="pe-chip-ref">Song</span>{m.song.playing}</p>}
              {m.video_url && <video className={m.wide ? 'pe-video pe-video--wide' : 'pe-video'} src={m.video_url} controls playsInline preload="metadata" />}
              <div className="pe-actions">
                {m.video_url && <a className="pe-btn pe-btn--main" href={m.video_url} download>Download</a>}
                {/* (spec 008: one editor — every change shows at once; a version made before editor clips keeps the old
                    edit screen) */}
                {m.clip_id
                  ? <Link className="pe-btn pe-btn--edit" href={`/editor/${m.clip_id}`} data-edit-video>✎ Edit video</Link>
                  : onEdit && <button type="button" className="pe-btn pe-btn--edit" onClick={onEdit}>✎ Edit video</button>}
              </div>
              {shots}
              {!!m.why?.length && <details className="pe-why" open={first}><summary>Why I made it this way</summary><dl className="br-plan">{m.why.map(w => <div key={w.label}><dt>{w.label}</dt><dd>{w.text}</dd></div>)}</dl></details>}
              <p className="pe-meta">{[m.length_s ? `${Math.round(m.length_s)} s video` : '', m.look ? `${m.look} look` : '', m.seconds ? `made in ${mins(m.seconds * 1000)}` : ''].filter(Boolean).join(' · ')}</p>
            </>
          )}
        </div>
      </div>
      <Asides items={m.asides?.filter(below)} />
    </>
  )
}
