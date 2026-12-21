import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Away } from '../types'

const now = atom({ plugin: 'fleet-street', key: 'now' } as const, 0)
const timerStart = atom({ plugin: 'fleet-street', key: 'timerStart' } as const, null as number | null)
const away = atom({ plugin: 'fleet-street', key: 'away' } as const, null as Away | null)

// The session timer's start lives in the store too, keyed by session, so a resume carries on counting.
export async function timerKey($: EngineInterface) {
  return `timer:${await $.session.id()}`
}
// When the person last did something (sent a prompt) or the main loop last finished; the away check measures from it.
export async function activeKey($: EngineInterface) {
  return `active:${await $.session.id()}`
}

export async function setTimer($: EngineInterface, start: number) {
  await $.store.set(await timerKey($), start)
  await update($, timerStart, () => start)
  await update($, away, () => null)
  await update($, now, () => Date.now())
}
