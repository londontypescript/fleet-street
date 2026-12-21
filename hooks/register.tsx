import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Away, BgTask, Context, Limit } from '../types'
import { bgCount, endTasksIn, noteAgentStep, refreshAgents, setBgCount, setBgTasks, taskLabel } from './agents'
import { drawBanner } from './banner'
import { refreshLocal } from './git'
import { refreshPrs } from './github'
import { codexModel } from './models'
import { refreshMusic } from './music'
import { setMainBranchName, setMilestoneName, setWorkVisible, workVisible } from './options'
import { refreshRecent, setSessionsVisible } from './sessions'
import { publishActivity, refreshSubs } from './subs'
import { activeKey, setTimer, timerKey } from './timer'
import { FINAL_COUNTDOWN_MS, TTL_API_MS, TTL_SUBSCRIPTION_MS } from './usage'

const limits = atom({ plugin: 'fleet-street', key: 'limits' } as const, [] as Limit[])
const context = atom({ plugin: 'fleet-street', key: 'context' } as const, null as Context | null)
const lastResponseAt = atom({ plugin: 'fleet-street', key: 'lastResponseAt' } as const, null as number | null)
const now = atom({ plugin: 'fleet-street', key: 'now' } as const, 0)
const timerStart = atom({ plugin: 'fleet-street', key: 'timerStart' } as const, null as number | null)
const away = atom({ plugin: 'fleet-street', key: 'away' } as const, null as Away | null)
// Background shells and monitors (background subagents are left out).
const bgTasks = atom({ plugin: 'fleet-street', key: 'bgTasks' } as const, [] as BgTask[])
// This session's choice from /toggle-sessions; null follows the showSessions option.
const sessionsShown = atom({ plugin: 'fleet-street', key: 'sessionsShown' } as const, null as boolean | null)

// Prompts that mean the person is at the keyboard (typed here or through Remote Control).
const PERSON_ORIGINS = new Set(['composer', 'bridge'])

// Module mirrors: the away check and the task bookkeeping read them without a state round trip.
let lastActive: number | null = null

async function markActive($: EngineInterface, t: number) {
  lastActive = t
  await $.store.set(await activeKey($), t)
}

export const register: Register = (on, options) => {
  const awayMs = Number(options.awayMinutes ?? 30) * 60_000
  const mainBranch = String(options.mainBranch ?? 'main')
  const showSessions = options.showSessions === true
  const workOn = options.showWork !== false
  setWorkVisible(workOn)
  setMainBranchName(mainBranch)
  setMilestoneName(String(options.milestone ?? '').trim())
  const contextWarn = Number(options.contextWarnTokens ?? 300_000)
  const contextHandover = Number(options.contextHandoverTokens ?? 450_000)
  // Mirrors of state the timer needs, so it can decide whether a redraw would change anything.
  let lastAt: number | null = null
  let ttl = TTL_API_MS
  let drawnKey = ''
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const usage = await $.session.usage()
    ttl = usage.rateLimits.length > 0 ? TTL_SUBSCRIPTION_MS : TTL_API_MS
    lastAt = await read($, lastResponseAt)
    await update($, limits, () => usage.rateLimits)
    await update($, context, () => usage.context)
    await update($, now, () => Date.now())
    const key = await timerKey($)
    const saved = await $.store.get(key)
    const start = typeof saved === 'number' ? saved : Date.now()
    if (saved !== start) await $.store.set(key, start)
    await update($, timerStart, () => start)
    const active = await $.store.get(await activeKey($))
    lastActive = typeof active === 'number' ? active : null
    setBgCount((await read($, bgTasks)).length)
    await $.command.register({ name: 'reset-timer', description: 'Restart the session timer in the fleet-street banner' })
    await $.command.register({
      name: 'toggle-sessions',
      description: 'Hide or show the recent-sessions row in the fleet-street banner for this session',
    })
    setSessionsVisible((await read($, sessionsShown)) ?? showSessions)
    void refreshLocal($)
    void refreshAgents($)
    void refreshRecent($).catch(err => $.ui.log(`fleet-street: recent sessions failed: ${err}`))
    void refreshSubs($).catch(err => $.ui.log(`fleet-street: sub-sessions failed: ${err}`))
    void refreshMusic($).catch(() => {})
    $.clock.every(1000, () => {
      const t = Date.now()
      // A checkout made outside the session (another terminal) shows within five seconds.
      if (Math.floor(t / 1000) % 5 === 0) void refreshLocal($)
      // A safety net: subagents are refreshed as their steps and turns come.
      if (Math.floor(t / 1000) % 5 === 0) void refreshAgents($)
      if (Math.floor(t / 1000) % 5 === 0) void publishActivity($).catch(() => {})
      // The shared files are read every five seconds; what they say decides when GitHub is asked.
      if (workVisible && Math.floor(t / 1000) % 5 === 0) void refreshPrs($)
      if (Math.floor(t / 1000) % 15 === 0) void refreshRecent($).catch(() => {})
      if (Math.floor(t / 1000) % 5 === 0) void refreshSubs($).catch(() => {})
      if (Math.floor(t / 1000) % 5 === 0) void refreshMusic($).catch(() => {})
      const left = lastAt === null ? Infinity : lastAt + ttl - t
      const key = left > 0 && left <= FINAL_COUNTDOWN_MS ? `s${Math.floor(t / 1000)}` : `m${Math.floor(t / 60_000)}:${left > 0}`
      if (key !== drawnKey) {
        drawnKey = key
        void update($, now, () => t)
      }
    })
    return result
  })

  on('command.run', { command: 'reset-timer' }, async $ => {
    await setTimer($, Date.now())
    return { text: 'Session timer restarted.' }
  })

  on('command.run', { command: 'toggle-sessions' }, async $ => {
    const shown = !((await read($, sessionsShown)) ?? showSessions)
    await update($, sessionsShown, () => shown)
    setSessionsVisible(shown)
    if (shown) void refreshRecent($).catch(() => {})
    return { text: shown ? 'Recent sessions shown.' : 'Recent sessions hidden.' }
  })

  on('prompt.submit', async ($, e, next) => {
    if (PERSON_ORIGINS.has(e.origin.kind)) {
      const t = Date.now()
      const started = await read($, timerStart)
      if (started !== null && lastActive !== null && t - lastActive >= awayMs) {
        const gapMs = t - lastActive
        await update($, away, () => ({ gapMs }))
      }
      await markActive($, t)
    }
    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const startedAt = Date.now()
    const result = await next(e)
    // Started in the background, or pushed there with Ctrl+B while it ran.
    const id = result.result && !result.isError ? result.result.backgroundTaskId : undefined
    if (id) {
      const task: BgTask = { id, label: taskLabel(e.description, e.command), startedAt, model: codexModel(e.command) }
      await setBgTasks($, list => [...list.filter(b => b.id !== id), task])
    }
    return result
  })

  on('tool.call', { tool: 'Monitor' }, async ($, e, next) => {
    const result = await next(e)
    const id = result.result && !result.isError ? result.result.taskId : undefined
    if (id) {
      const task: BgTask = { id, label: `monitor ${e.description}`, startedAt: Date.now() }
      await setBgTasks($, list => [...list.filter(b => b.id !== id), task])
    }
    return result
  })

  on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
    const result = await next(e)
    const id = e.task_id ?? e.shell_id
    if (id && bgCount > 0) await setBgTasks($, list => list.filter(b => b.id !== id))
    return result
  })

  // A finished task reports back as a notification row, in a turn of its own or folded into a running one.
  on('session.append', async ($, e, next) => {
    const result = await next(e)
    if (bgCount > 0 && e.message.type === 'user') {
      for (const block of e.message.content) {
        if (block.type === 'text' && typeof block.text === 'string') await endTasksIn($, block.text)
      }
    }
    return result
  })

  // The safety net: each main turn's end lists the work still in flight.
  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)
    const inFlight = e.background_tasks
    if (inFlight) {
      const live = inFlight.filter(b => b.type !== 'subagent')
      await setBgTasks($, list => {
        const kept = list.filter(b => live.some(l => l.id === b.id))
        const seen = new Set(kept.map(b => b.id))
        const found = live
          .filter(l => !seen.has(l.id))
          .map(l => ({
            id: l.id,
            label: taskLabel(l.description, l.command ?? ''),
            startedAt: Date.now(),
            model: l.command ? codexModel(l.command) : undefined,
          }))
        return found.length === 0 && kept.length === list.length ? list : [...kept, ...found]
      })
    }
    return result
  })

  on('session.measure', async ($, e, next) => {
    ttl = e.rateLimits.length > 0 ? TTL_SUBSCRIPTION_MS : TTL_API_MS
    await update($, limits, () => e.rateLimits)
    await update($, context, () => e.context)
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) noteAgentStep($, e.agentId, e.model, typeof e.effort === 'string' ? e.effort : undefined)
    const result = yield* next(e)
    if (e.agentId === undefined) {
      const at = Date.now()
      lastAt = at
      await update($, lastResponseAt, () => at)
      await update($, now, () => at)
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      const at = Date.now()
      lastAt = at
      await update($, lastResponseAt, () => at)
      await update($, now, () => at)
      await markActive($, at)
      // Not awaited: a slow git or gh never holds up the turn.
      void refreshLocal($)
      if (workVisible) void refreshPrs($)
    } else {
      // A subagent's turn ended: it may have finished.
      void refreshAgents($)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    return drawBanner($, e, { ttl: () => ttl, showSessions, contextWarn, contextHandover, mainBranch, workOn })
  })
}
