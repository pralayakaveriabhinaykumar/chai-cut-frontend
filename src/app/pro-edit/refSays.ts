/**
 * The song of a reference reel (the server's REF_FOLLOW on): what can be known before anything is sent, so that nobody is asked what is
 * settled. The worker reads the same words again (its lib/refSong.ts: keep them in step) and has the last say; only it can hear the reel.
 */
const SONG = String.raw`(?:song|music|audio|track|tune|bgm|sound)\b`
const SOURCE = String.raw`(?:(?:style\s+)?(?:reference|ref|inspiration|sample|example)(?:\s+(?:reel|video|clip))?|(?:reel|video)\s+(?:that\s+)?I\s+(?:sent|gave|shared|uploaded|attached|added)|reel)`
const THE_REELS = [new RegExp(String.raw`\b${SONG}[^.!?\n]{0,25}?\b(?:from|of|in|as|like|on)\s+(?:(?:the|my|that|this|our|your)\s+)?${SOURCE}\b`, 'i'), new RegExp(String.raw`\b${SOURCE}(?:['’]?s)?\s+(?:own\s+|original\s+)?${SONG}`, 'i'), new RegExp(String.raw`\bsame\s+${SONG}`, 'i')]
const NOT_BEFORE = /\b(?:do\s*n[o'’]?t|do not|not|never|without|no|other than|instead of|except|remove|skip)\b[^.!?,;\n]{0,30}$/i
const MOOD = String.raw`(?:calm|warm|minimal|emotional|cinematic|upbeat|driving|party|dark|lo-?fi|chill|sad|happy|romantic|soft|peaceful|relaxing|epic|club|energetic|hype|cheerful|fun|devotional|folk|classical|instrumental|piano|telugu|hindi|tamil|malayalam|kannada|english|punjabi|marathi|bengali)`
const NONE = /\b(?:no|without(?:\s+any)?|remove(?:\s+the)?|don['’]?t\s+(?:want|add|use|put)(?:\s+any)?)\s+(?:background\s+)?(?:song|music|bgm)\b/i
const OTHER = [
  new RegExp(String.raw`(?<!\b(?:no|not|without|don'?t want|any)\s(?:\w+\s)?)\b${MOOD}\s+(?:\w+\s+)?(?:song|music|track|tune|bgm|beats?)\b`, 'i'),
  new RegExp(String.raw`\b(?:song|music|track|bgm)\s+(?:should\s+be|must\s+be|to\s+be|is|:)\s*(?:a\s+|very\s+)?${MOOD}\b`, 'i'),
  /\b(?:different|other|another|usual|library)\s+(?:\w+\s+)?(?:song|music|track|bgm)\b/i,
  /\b(?:song|track)\s+(?:called|named)\b|\b(?:song|track)\s*[“"][^”"\n]{2,60}[”"]|[“"][^”"\n]{2,60}[”"]\s+(?:song|track)\b/i,
]
/** What their words settle: the reel's song, another music (or none), or nothing */
export function musicSaid(text: string): 'reel' | 'other' | null {
  for (const r of THE_REELS) { const m = r.exec(text); if (m) return NOT_BEFORE.test(text.slice(0, m.index)) ? 'other' : 'reel' }
  return NONE.test(text) || OTHER.some(r => r.test(text)) ? 'other' : null
}

/** Has the video a sound track at all? Read from its index, without its pictures. Null: this file does not say (not an MP4 or MOV) */
export async function hasSound(file: Blob): Promise<boolean | null> {
  const bytes = async (at: number, n: number) => new DataView(await file.slice(at, at + n).arrayBuffer())
  try {
    for (let at = 0, i = 0; at + 8 <= file.size && i < 1000; i++) {
      const h = await bytes(at, 16), name = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7)), small = h.getUint32(0)
      const size = small === 1 ? Number(h.getBigUint64(8)) : small || file.size - at
      if (size < 8) return null
      if (name === 'moov') return size > 64e6 ? null : new TextDecoder('latin1').decode(await bytes(at, size)).includes('soun')
      at += size
    }
  } catch { /* cut off, or not such a file */ }
  return null
}
