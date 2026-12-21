import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderChildren } from 'claude-code'

import type { Away, BgTask, Context, DiffState, Limit, NowPlaying, PrState, RecentSession, RepoName, SubSession, Subagent, Worktree } from '../types'

import { listParts } from './components'
import type { BannerEvent, Draw } from './components'
import { fmtElapsed, fmtReset, fmtTokens } from './format'
import type { Width } from './layout'
import { topRow } from './row-top'
import { statusRow } from './row-status'
import { agRow, bgRow } from './rows-agents'
import { recentRow, subsRow } from './rows-sessions'
import { prCiRows, wtRow } from './rows-work'
import { setTimer } from './timer'
import { BAR_WIDTH, FINAL_COUNTDOWN_MS, LABELS, contextColor, fmtCacheLeft, filledCells, levelColor } from './usage'

const limits = atom({ plugin: 'fleet-street', key: 'limits' } as const, [] as Limit[])
const context = atom({ plugin: 'fleet-street', key: 'context' } as const, null as Context | null)
const lastResponseAt = atom({ plugin: 'fleet-street', key: 'lastResponseAt' } as const, null as number | null)
const now = atom({ plugin: 'fleet-street', key: 'now' } as const, 0)
const timerStart = atom({ plugin: 'fleet-street', key: 'timerStart' } as const, null as number | null)
const away = atom({ plugin: 'fleet-street', key: 'away' } as const, null as Away | null)
// The repository's other worktrees (not the one this session is in), in git's order.
const worktrees = atom({ plugin: 'fleet-street', key: 'worktrees' } as const, [] as Worktree[])
// Background shells and monitors (background subagents are left out).
const bgTasks = atom({ plugin: 'fleet-street', key: 'bgTasks' } as const, [] as BgTask[])
// This session's subagents, running or lately finished.
const agents = atom({ plugin: 'fleet-street', key: 'agents' } as const, [] as Subagent[])
// The session folder's branch, `@<hash>` on a detached HEAD, null outside a git repository.
const branch = atom({ plugin: 'fleet-street', key: 'branch' } as const, null as string | null)
// The three most recently updated other sessions, across every project, newest first; null until a scan
// finds the desktop app's session records (never, on a machine without the desktop app).
const recent = atom({ plugin: 'fleet-street', key: 'recent' } as const, null as RecentSession[] | null)
// The desktop sessions this one started, not archived, in the order they were made; null without the desktop app
// or before this session's own record is found.
const subs = atom({ plugin: 'fleet-street', key: 'subs' } as const, null as SubSession[] | null)
// The track Apple Music is playing; null while it plays nothing, or off a Mac.
const nowPlaying = atom({ plugin: 'fleet-street', key: 'nowPlaying' } as const, null as NowPlaying | null)
// The repository (or folder) the top row names; null until the first local refresh.
const repoName = atom({ plugin: 'fleet-street', key: 'repoName' } as const, null as RepoName | null)
// This session's choice from /toggle-sessions; null follows the showSessions option.
const sessionsShown = atom({ plugin: 'fleet-street', key: 'sessionsShown' } as const, null as boolean | null)
// The open PRs from this session's branch and the worktrees' branches; null when the repository isn't on GitHub.
const prs = atom({ plugin: 'fleet-street', key: 'prs' } as const, null as PrState | null)
// The branch's diff against the main branch; null outside a git repository or with the work row off.
const diff = atom({ plugin: 'fleet-street', key: 'diff' } as const, null as DiffState | null)

// A desktop draws proportional text, which takes about this share of the cells its length suggests.
const DESKTOP_TEXT_SCALE = 0.85

// What the banner is drawn from beside its state: the options, and the prompt cache's lifetime.
// ttl is a getter: the cache lifetime can change while the render waits for its state.
type BannerOptions = { ttl: () => number; showSessions: boolean; contextWarn: number; contextHandover: number; mainBranch: string; workOn: boolean }

export async function drawBanner($: EngineInterface, e: BannerEvent, { ttl, showSessions, contextWarn, contextHandover, mainBranch, workOn }: BannerOptions) {
  const { Box, Button, Text } = $.ui.resolve(e)
  // The clock's ticks set `now` to redraw, but they fall behind while the engine is busy; every redraw uses
  // the real time.
  const t = Math.max(await read($, now), Date.now())
  const ls = await read($, limits)
  const ctx = await read($, context)
  const last = await read($, lastResponseAt)
  const started = await read($, timerStart)
  const gap = await read($, away)
  const trees = await read($, worktrees)
  const onBranch = await read($, branch)
  const bg = await read($, bgTasks)
  const subagents = await read($, agents)
  const sessions = await read($, recent)
  const sessionsOn = (await read($, sessionsShown)) ?? showSessions
  const prState = await read($, prs)
  const diffState = await read($, diff)
  const subList = await read($, subs)
  const repo = await read($, repoName)
  const playing = await read($, nowPlaying)

  // Spacing comes from Box gaps, not spaces inside Text: the desktop surface trims those.
  const sep = <Text dimColor>│</Text>
  const parts: RenderChildren[] = []

  for (const l of ls) {
    const reset = l.resetsAt ? fmtReset(Date.parse(l.resetsAt) - t) : null
    const filled = filledCells(l.percentUsed)
    parts.push(
      <Box columnGap={1}>
        <Text bold>{LABELS[l.kind] ?? l.kind}</Text>
        <Box>
          <Text color={levelColor(l.percentUsed)}>{'█'.repeat(filled)}</Text>
          <Text color="gray">{'█'.repeat(BAR_WIDTH - filled)}</Text>
        </Box>
        <Text color={levelColor(l.percentUsed)}>{Math.round(l.percentUsed)}%</Text>
        {reset ? <Text dimColor>{reset}</Text> : null}
      </Box>,
    )
  }
  if (ls.length === 0) {
    parts.push(<Text dimColor>limits: waiting for first reply</Text>)
  }

  if (ctx) {
    const pct = ctx.percent ?? 0
    const color = contextColor(pct, ctx.tokens ?? 0, contextWarn, contextHandover)
    parts.push(
      <Box columnGap={1}>
        <Text bold>ctx</Text>
        <Text color={color}>
          {fmtTokens(ctx.tokens ?? 0)}/{fmtTokens(ctx.window)}
        </Text>
        <Text color={color}>{pct}%</Text>
      </Box>,
    )
  }

  const cache = (color: string | undefined, dot: string, label: string) => (
    <Box columnGap={1}>
      <Text bold>cache</Text>
      <Text color={color} dimColor={color === undefined}>
        {dot}
      </Text>
      <Text color={color} dimColor={color === undefined}>
        {label}
      </Text>
    </Box>
  )
  if (last === null) {
    parts.push(cache(undefined, '○', 'cold'))
  } else if (e.props.isWorking) {
    parts.push(cache('green', '●', 'live'))
  } else {
    const left = last + ttl() - t
    parts.push(
      left > 0
        ? cache(left < 60_000 ? 'red' : left <= FINAL_COUNTDOWN_MS ? 'yellow' : 'green', '●', fmtCacheLeft(left))
        : cache('red', '○', 'expired'),
    )
  }

  const firstLine = (
    <Box width="100%" flexWrap="nowrap" justifyContent="space-between" columnGap={1}>
      {parts.flatMap((p, i) => (i === 0 ? [p] : [sep, p]))}
    </Box>
  )

  const awayLine =
    gap && started !== null ? (
      <Box columnGap={1}>
        <Text color="yellow">Away {fmtElapsed(gap.gapMs)}: keep the timer going?</Text>
        <Button key="continue" label="Continue" hotkey="c" variant="primary" onPress={() => update($, away, () => null)} />
        <Button
          key="skip"
          label="Skip the gap"
          hotkey="s"
          onPress={() => setTimer($, Math.min(Date.now(), started + gap.gapMs))}
        />
        <Button key="restart" label="Restart" hotkey="r" onPress={() => setTimer($, Date.now())} />
      </Box>
    ) : null

  // Under a minute reads <1m, so the banner keeps its once-a-minute redraw.
  const span = (ms: number) => (ms < 60_000 ? '<1m' : fmtElapsed(ms))
  const scale = e.surface === 'terminal' ? 1 : DESKTOP_TEXT_SCALE
  // Whether a line of this much text and this many gap columns fits: a desktop's proportional text takes fewer
  // cells than its length, but a Box's gaps are whole columns on every surface.
  const fits = (w: Width) => w.text * scale + w.gaps <= e.props.bodyColumns

  const kit = { e, Box, Button, Text, t, sep, scale, fits, span }
  const d: Draw = { ...kit, ...listParts(kit) }
  const wtLine = wtRow(d, trees, mainBranch)
  const agLine = agRow(d, subagents, bg)
  const bgLine = bgRow(d, bg)
  const topLine = topRow($, d, { workOn, prState, repo })
  const statusLine = statusRow($, d, { started, workOn, diffState, onBranch, mainBranch, playing })
  const subsLine = subsRow($, d, subList)
  const { prLine, ciLine } = prCiRows($, d, { workOn, prState })
  const recentLine = recentRow($, d, { sessionsOn, sessions })

  if (!topLine && !awayLine && !statusLine && !subsLine && !agLine && !bgLine && !wtLine && !prLine && !ciLine && !recentLine) {
    return firstLine
  }

  // A blank line between rows while they all fit in the rows the band may take. When they don't, a desktop
  // shares what's left evenly between them as part lines, rounded down so the rows never scroll behind the
  // band's `n more`; elsewhere a gap is a whole line, so they're packed tight. Each row is one line but the
  // top row, which takes two with its rule, and the recent-sessions cells, which take three; the gaps go
  // between rows.
  const shown = [topLine, awayLine, statusLine, subsLine, agLine, bgLine, wtLine, prLine, ciLine, recentLine].filter(Boolean).length + 1
  const height = shown + (topLine ? 1 : 0) + (recentLine && sessions !== null && sessions.length > 0 ? 2 : 0)
  const share = Math.max(0, Math.min(1, (e.props.maxRows - height) / (shown - 1)))
  const spacing = e.surface === 'desktop' ? Math.floor(share * 100) / 100 : Math.floor(share)

  return (
    <Box width="100%" flexDirection="column" rowGap={spacing}>
      {topLine}
      {firstLine}
      {awayLine}
      {statusLine}
      {subsLine}
      {agLine}
      {bgLine}
      {wtLine}
      {prLine}
      {ciLine}
      {recentLine}
    </Box>
  )
}
