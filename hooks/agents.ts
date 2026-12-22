import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { BgTask, Subagent } from '../types'
import { modelLabel } from './models'

// Background shells and monitors (background subagents are left out).
const bgTasks = atom({ plugin: 'fleet-street', key: 'bgTasks' } as const, [] as BgTask[])
// This session's subagents, running or lately finished.
const agents = atom({ plugin: 'fleet-street', key: 'agents' } as const, [] as Subagent[])

// Module mirrors: the away check and the task bookkeeping read them without a state round trip.
export let bgCount = 0
export const setBgCount = (n: number) => {
  bgCount = n
}

// `cd repo && npm run dev -- --port 3000` → `npm run dev -- --port 3000`: a task's label when its call gave no
// description. The row cuts labels to fit.
const shortCommand = (command: string) => {
  const last =
    command
      .split(/\s*&&\s*/)
      .filter(part => !/^cd\s/.test(part.trim()))
      .pop() ?? command
  return last.replace(/\s+/g, ' ').trim()
}
// A task by the description its call gave (what the app's own task list shows), else its command.
export const taskLabel = (description: string | undefined, command: string) => description?.replace(/\s+/g, ' ').trim() || shortCommand(command)

export async function setBgTasks($: EngineInterface, fn: (list: BgTask[]) => BgTask[]) {
  await update($, bgTasks, list => {
    const next = fn(list)
    bgCount = next.length
    return next
  })
}

// A task-notification names its task as <task-id>…</task-id>.
export async function endTasksIn($: EngineInterface, text: string) {
  if (bgCount === 0 || !text.includes('<task-notification')) return
  const ids = new Set([...text.matchAll(/<task-id>([^<]+)<\/task-id>/g)].flatMap(m => (m[1] ? [m[1].trim()] : [])))
  if (ids.size > 0) await setBgTasks($, list => list.filter(b => !ids.has(b.id)))
}

// The model and effort each subagent's latest step asked for, by agent id, and when. Only read from events as
// they pass: nothing hooks a subagent's start, which crashed the mod for subagents in worktrees.
const agentNotes = new Map<string, { model: string; effort?: string; at: number }>()
// How long notes for an agent the list never showed are kept.
const AGENT_NOTE_MS = 10 * 60_000
// When each agent was first seen and first seen finished, and how it last looked.
export const agentSeen = new Map<string, { firstSeen: number; endedAt?: number; last?: Subagent }>()
const FINISHED = new Set(['completed', 'failed', 'killed'])
// A finished subagent stays on the row this long, so a quick one is still seen.
const AGENT_DONE_MS = 2 * 60_000

let agentsShown: string | undefined
let agentsRunning = false
let agentsAgain = false
let agentsFailed = false

// The session's subagents from the engine's own list, polled: running ones, and finished ones for two minutes.
export async function refreshAgents($: EngineInterface) {
  if (agentsRunning) {
    agentsAgain = true
    return
  }
  agentsRunning = true
  try {
    do {
      agentsAgain = false
      await scanAgents($)
    } while (agentsAgain)
    agentsFailed = false
  } catch (err) {
    if (!agentsFailed) $.ui.log(`fleet-street: agent list failed: ${err}`)
    agentsFailed = true
  } finally {
    agentsRunning = false
  }
}

async function scanAgents($: EngineInterface) {
  const t = Date.now()
  const list = await $.agent.list()
  const ids = new Set<string>()
  for (const a of list) {
    ids.add(a.id)
    const seen = agentSeen.get(a.id) ?? { firstSeen: t }
    // A finished agent may be resumed under its id: it is running again, not finished.
    seen.endedAt = FINISHED.has(a.status) ? (seen.endedAt ?? t) : undefined
    const noted = agentNotes.get(a.id)
    seen.last = {
      id: a.id,
      description: (a.description || a.name || a.type).replace(/\s+/g, ' ').trim(),
      status: a.status,
      model: modelLabel(noted?.model, noted?.effort),
      firstSeen: seen.firstSeen,
      endedAt: seen.endedAt,
    }
    agentSeen.set(a.id, seen)
  }
  const expired = (s: { endedAt?: number }) => s.endedAt !== undefined && t - s.endedAt > AGENT_DONE_MS
  for (const [id, seen] of agentSeen) {
    // One the engine has dropped stays as it was last seen, finished, for the rest of its two minutes.
    if (!ids.has(id) && seen.last) {
      seen.endedAt ??= t
      seen.last = { ...seen.last, status: FINISHED.has(seen.last.status) ? seen.last.status : 'completed', endedAt: seen.endedAt }
    }
    // Kept while the engine lists it, so an expired one isn't taken for new; hidden once expired.
    if (!ids.has(id) && expired(seen)) {
      agentSeen.delete(id)
      // Notes taken after it finished belong to it resumed, and stay for its next listing.
      const noted = agentNotes.get(id)
      if (noted && noted.at <= (seen.endedAt ?? 0)) agentNotes.delete(id)
    }
  }
  // Notes for an agent never listed (it came and went between polls) go once they're stale.
  for (const [id, noted] of agentNotes) {
    if (!agentSeen.has(id) && !ids.has(id) && t - noted.at > AGENT_NOTE_MS) agentNotes.delete(id)
  }
  const found = [...agentSeen.values()].flatMap(s => (s.last && !expired(s) ? [s.last] : []))
  const key = JSON.stringify(found)
  if (key !== agentsShown) {
    agentsShown = key
    await update($, agents, () => found)
  }
}

// A subagent's step names its model and effort before its request goes; noted, and the list refreshed when
// that's news or the agent is new.
export function noteAgentStep($: EngineInterface, id: string, model: string, effort: string | undefined) {
  const noted = agentNotes.get(id)
  agentNotes.set(id, { model, effort, at: Date.now() })
  // A step means it's running: a finished one has been resumed.
  const seen = agentSeen.get(id)
  if (seen) seen.endedAt = undefined
  if (!agentSeen.has(id) || noted?.model !== model || noted.effort !== effort) void refreshAgents($)
}
