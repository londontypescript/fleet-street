import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { BgTask, SubSession, Subagent } from '../types'
import { agentSeen } from './agents'
import { readRecords } from './sessions'
import type { SessionRecord } from './sessions'
import { configRoot } from './shared'
import { transcriptTurn, turns } from './transcripts'

// Background shells and monitors (background subagents are left out).
const bgTasks = atom({ plugin: 'fleet-street', key: 'bgTasks' } as const, [] as BgTask[])
// The desktop sessions this one started, not archived, in the order they were made; null without the desktop app
// or before this session's own record is found.
const subs = atom({ plugin: 'fleet-street', key: 'subs' } as const, null as SubSession[] | null)

let subsRunning = false
let subsShown: string | undefined

// The desktop sessions this one started (their records name it as the one they were spawned from), not
// archived, each with what it's doing. null when there's no desktop app or this session has no record there
// (a terminal session).
export async function refreshSubs($: EngineInterface) {
  if (subsRunning) return
  subsRunning = true
  try {
    const list = await readRecords($)
    const current = await $.session.id()
    const own = list?.find(r => r.cliId === current)
    let next: SubSession[] | null = null
    if (list && own) {
      next = []
      for (const r of list.filter(r => r.parent === own.id && !r.archived).sort((a, b) => a.createdAt - b.createdAt)) {
        next.push({ id: r.id, name: r.spawnName ?? r.title, link: `claude://claude.ai/epitaxy/${r.id}`, ...(await subStatus($, r)) })
      }
    }
    const key = JSON.stringify(next)
    if (key !== subsShown) {
      subsShown = key
      await update($, subs, () => next)
    }
  } finally {
    subsRunning = false
  }
}

// A sub-session mid-turn is working, unless the turn is held on a question for the person; one between turns
// is waiting, unless its turn ended blocked on the person or its banner says it has work running in the
// background. It last did anything when its record or its transcript last changed (the record isn't written
// mid-turn).
async function subStatus($: EngineInterface, r: SessionRecord): Promise<Pick<SubSession, 'status' | 'lastAt' | 'ag' | 'bg'>> {
  const turn = r.cliId && r.cwd ? await transcriptTurn($, r.cliId, r.cwd) : null
  const lastAt = Math.max(r.updatedAt, (r.cliId && turns.get(r.cliId)?.mtimeMs) || 0)
  // A turn gone still mid-way didn't end in a wrap-up, so the record's flag is an older turn's.
  const status =
    turn?.turn === 'asking' ? 'needsYou' : turn?.turn === 'running' ? 'working' : r.needsUser && !turn?.stale ? 'needsYou' : 'waiting'
  if (status === 'waiting' && r.cliId) {
    const a = await readActivity($, r.cliId)
    if (a && a.ag + a.bg > 0) return { status: 'background', lastAt, ag: a.ag, bg: a.bg }
  }
  return { status, lastAt }
}

// What a session has running beside its turns, for the session that started it to read: its subagents at work
// and its background runs of another provider's agent (ag), and its background shells and monitors (bg), as its
// own ag and bg rows count them. Each session writes its own file when that changes, and again every
// ACTIVITY_BEAT_MS while anything runs; a file older than ACTIVITY_STALE_MS is from a session that stopped
// without saying so (the app quit), and says nothing.
type Activity = { at: number; ag: number; bg: number }
const ACTIVITY_BEAT_MS = 30_000
const ACTIVITY_STALE_MS = 90_000
const AGENT_AT_WORK = new Set<Subagent['status']>(['running', 'pending', 'waiting'])
let activityShown = ''
let activityAt = 0

async function activityPath($: EngineInterface, cliId: string) {
  const config = await configRoot($)
  return config === null ? null : `${config}/fleet-street/activity/${cliId.replace(/[^A-Za-z0-9-]/g, '_')}.json`
}

export async function publishActivity($: EngineInterface) {
  const bg = await read($, bgTasks)
  const runs = bg.filter(b => b.model).length
  const ag = [...agentSeen.values()].filter(s => s.last && s.endedAt === undefined && AGENT_AT_WORK.has(s.last.status)).length + runs
  const key = `${ag}:${bg.length - runs}`
  const t = Date.now()
  if (key === activityShown && (key === '0:0' || t - activityAt < ACTIVITY_BEAT_MS)) return
  const path = await activityPath($, await $.session.id())
  if (path === null) return
  const a: Activity = { at: t, ag, bg: bg.length - runs }
  // Noted only once written, so a failed write is tried again next time.
  await $.fs.write(path, JSON.stringify(a))
  activityShown = key
  activityAt = t
}

// The last good copy of each session's file, for when a read finds it torn mid-write.
const activityKnown = new Map<string, Activity>()

async function readActivity($: EngineInterface, cliId: string): Promise<Activity | null> {
  const path = await activityPath($, cliId)
  if (path === null) return null
  let a = activityKnown.get(cliId)
  try {
    const got = JSON.parse(await $.fs.read(path)) as Activity
    if (typeof got?.at === 'number' && typeof got.ag === 'number' && typeof got.bg === 'number') {
      a = got
      activityKnown.set(cliId, got)
    }
  } catch {
    // Missing, or torn: the last good copy stands in, until it too is stale.
  }
  return a && Date.now() - a.at < ACTIVITY_STALE_MS ? a : null
}
