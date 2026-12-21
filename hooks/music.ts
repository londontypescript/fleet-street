import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { NowPlaying } from '../types'
import { ok } from './util'

// The track Apple Music is playing; null while it plays nothing, or off a Mac.
const nowPlaying = atom({ plugin: 'fleet-street', key: 'nowPlaying' } as const, null as NowPlaying | null)

// What Apple Music is playing, asked through AppleScript: the title and the artist a tab apart, nothing while it
// isn't running (it isn't started to ask) or isn't playing. A stream without a track says nothing too; being
// refused control of Music fails the script.
const NOW_PLAYING_SCRIPT = [
  'if application "Music" is running then',
  'tell application "Music"',
  'if player state is playing then',
  'try',
  'return (name of current track) & tab & (artist of current track)',
  'end try',
  'end if',
  'end tell',
  'end if',
  'return ""',
]
let musicRunning = false
// A failed answer (no osascript off a Mac, or Claude not yet let control Music) is asked again a minute later.
let musicRetryAt = 0
let musicShown = ''

// Clicking the track brings Apple Music to the front.
export async function openMusic($: EngineInterface) {
  const ran = await $.process.run(['open', '-a', 'Music']).catch(() => null)
  if (!ok(ran)) $.ui.toast('Could not open Apple Music')
}

export async function refreshMusic($: EngineInterface) {
  if (musicRunning || Date.now() < musicRetryAt) return
  musicRunning = true
  try {
    const ran = await $.process
      .run(['osascript', ...NOW_PLAYING_SCRIPT.flatMap(line => ['-e', line])], { timeoutMs: 5000 })
      .catch(() => null)
    let next: NowPlaying | null = null
    if (ok(ran)) {
      const [title = '', artist = ''] = ran.stdout.replace(/\r?\n$/, '').split('\t')
      if (title.trim()) next = { title: title.trim(), artist: artist.trim() }
    } else {
      musicRetryAt = Date.now() + 60_000
    }
    const key = JSON.stringify(next)
    if (key !== musicShown) {
      musicShown = key
      await update($, nowPlaying, () => next)
    }
  } finally {
    musicRunning = false
  }
}
