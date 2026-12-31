'use client'

// Under the style reference of a new edit (REF_FOLLOW on the server): what is taken from the reel, and whether its song is. Nothing is
// chosen for them, and the edit can be sent without an answer: the plan card asks then.
import { musicSaid } from './refSays'

export function RefSong({ song, onChoose, prompt, own, silent, canAdd, locked }: {
  /** Their answer; undefined: none yet */ song?: boolean; onChoose: (yes: boolean) => void; prompt: string
  /** They added a song themselves */ own: boolean; /** The reel has no sound track */ silent: boolean; /** There is a place for their own song here */ canAdd: boolean; locked: boolean
}) {
  const said = musicSaid(prompt), add = canAdd ? ', or you add yours below' : ''
  const settled = own ? 'Your own song plays, not the one in this reel.' : said === 'other' ? 'Its song is not used: your message says what music you want.' : silent ? `This reel has no sound, so there is no song to use. I pick one${add}.` : said === 'reel' ? 'Its song is used, as you wrote. Only use music you have the right to use.' : null
  return (
    <div className="rs" data-ref-song>
      <p className="rs-what">In a montage I copy this reel’s colours, cuts and effects{settled ? '.' : ', and its song if you want it.'}</p>
      {settled ? <p className="rs-settled" role="status">{settled}</p> : (
        <div className="rs-ask" role="group" aria-labelledby="rs-ask" aria-describedby="rs-right">
          <b id="rs-ask">Use the song from this reel?</b>
          <div className="rs-buttons">
            <button type="button" aria-pressed={song === true} disabled={locked} onClick={() => onChoose(true)}>Yes, use it</button>
            <button type="button" aria-pressed={song === false} disabled={locked} onClick={() => onChoose(false)}>No, another song</button>
          </div>
          <p id="rs-right">{song === false ? `I pick another song${add}.` : 'Only use music you have the right to use. When someone talks to the camera, its song is not used.'}</p>
        </div>
      )}
    </div>
  )
}
