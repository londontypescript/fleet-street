import type { EngineInterface } from 'claude-code'

import type { Checks, CiRun, Pr, PrState, Worktree } from '../types'
import { CI_DONE_MS } from './checks'
import type { Draw } from './components'
import { truncate } from './format'
import type { Part, Piece } from './layout'
import { countPiece, firstAndRest } from './layout'
import { openUrl } from './open'

// How each result is drawn, and which wins when a count stands for several PRs.
const CHECK_MARKS: Record<Checks['state'], { mark: string; color: string | undefined; rank: number }> = {
  fail: { mark: '✗', color: 'red', rank: 4 },
  running: { mark: '●', color: 'cyan', rank: 3 },
  waiting: { mark: '○', color: 'cyan', rank: 2 },
  unknown: { mark: '?', color: undefined, rank: 1 },
  pass: { mark: '✓', color: 'green', rank: 0 },
}

export function wtRow({ listPart, fullLine }: Draw, trees: Worktree[], mainBranch: string) {
  // wt: the worktrees made by hand, each by its branch. Subagents' worktrees are left out: their agents are on
  // the ag row.
  const ownTrees = trees.filter(w => !w.agent)
  const treePiece = (w: Worktree, max: number): Piece => ({
    key: w.path,
    parts: [{ text: truncate(w.name, max), color: w.name === mainBranch ? 'green' : 'cyan' }],
  })
  const wtLayouts: Piece[][] =
    ownTrees.length === 0
      ? []
      : [
          ownTrees.map(w => treePiece(w, Infinity)),
          ownTrees.map(w => treePiece(w, 24)),
          ownTrees.map(w => treePiece(w, 12)),
          ...firstAndRest(
            ownTrees.map(w => treePiece(w, 12)),
            hidden => ({ key: 'more', parts: [{ text: `+${hidden.length}`, color: 'cyan' }] }),
          ),
          [countPiece(ownTrees.length, 'cyan')],
        ]
  const wtLine = wtLayouts.length === 0 ? null : fullLine(listPart('wt', wtLayouts))
  return wtLine
}

export function prCiRows($: EngineInterface, { t, listPart, fullLine }: Draw, { workOn, prState }: { workOn: boolean; prState: PrState | null }) {
  // pr: the open PRs, each with its checks passed out of the total; drawn only while one is open.
  const prList = workOn && prState?.kind === 'ok' ? prState.prs : []
  const stale = prState?.kind === 'ok' && prState.stale
  const prLabel = (p: Pr, max: number | null) => (max === null || p.title === '' ? `#${p.number}` : `#${p.number} ${truncate(p.title, max)}`)
  const checksPart = (state: Checks['state'], text: string): Part => ({
    text,
    color: stale ? undefined : CHECK_MARKS[state].color,
    dim: stale || state === 'unknown',
  })
  // A result's mark and count, then the first failed checks by name (`✗ 3/4 windows +1`), as many as `names`
  // says, each cut to `max`.
  // A state saved before failed names were kept has none, until the next refresh.
  const resultParts = (checks: Checks | null, names: number, max: number): Part[] => {
    const failedNames = checks?.failed ?? []
    return checks
      ? [
          checksPart(
            checks.state,
            checks.total === 0 ? CHECK_MARKS[checks.state].mark : `${CHECK_MARKS[checks.state].mark} ${checks.passed}/${checks.total}`,
          ),
          ...(names > 0 && failedNames.length > 0
            ? [
                {
                  text:
                    failedNames
                      .slice(0, names)
                      .map(n => truncate(n, max))
                      .join(', ') + (failedNames.length > names ? ` +${failedNames.length - names}` : ''),
                  color: stale ? undefined : 'red',
                  dim: stale,
                },
              ]
            : []),
        ]
      : []
  }
  // A PR in conflict with its base is marked ⚠: its pull_request workflows won't run until that's resolved.
  const conflictPart: Part = { text: '⚠', color: stale ? undefined : 'red', dim: stale }
  const prPiece = (p: Pr, max: number | null, names = 0): Piece => ({
    key: `pr:${p.number}`,
    parts: [
      { text: prLabel(p, max), dim: p.draft || stale, press: () => openUrl($, p.url) },
      ...(p.conflict ? [conflictPart] : []),
      ...resultParts(p.checks, names, 16),
    ],
  })
  const worstCheck = prList.reduce<Checks['state'] | null>(
    (w, p) => (p.checks && (w === null || CHECK_MARKS[p.checks.state].rank > CHECK_MARKS[w].rank) ? p.checks.state : w),
    null,
  )
  const prLayouts = [
    prList.map(p => prPiece(p, Infinity, 2)),
    prList.map(p => prPiece(p, 32, 1)),
    prList.map(p => prPiece(p, 32)),
    prList.map(p => prPiece(p, 16)),
    prList.map(p => prPiece(p, null)),
    [
      countPiece(
        prList.length,
        undefined,
        ...(prList.some(p => p.conflict) ? [conflictPart] : []),
        ...(worstCheck ? [checksPart(worstCheck, CHECK_MARKS[worstCheck].mark)] : []),
      ),
    ],
  ]
  const prLine = prList.length === 0 ? null : fullLine(listPart('pr', prLayouts))

  // ci: the workflow runs a push, a dispatch, a release or a schedule started, each with its jobs passed out of
  // the total and the failed ones by name; a finished one stays for ten minutes.
  const runList = workOn && prState?.kind === 'ok' ? (prState.runs ?? []).filter(r => r.doneAt === undefined || t - r.doneAt < CI_DONE_MS) : []
  const runPiece = (r: CiRun, max: number, names: number): Piece => ({
    key: `ci:${r.id}`,
    parts: [{ text: truncate(r.workflow, max), dim: stale }, ...resultParts(r.checks, names, 16)],
  })
  const worstRun = runList.reduce<Checks['state'] | null>(
    (w, r) => (r.checks && (w === null || CHECK_MARKS[r.checks.state].rank > CHECK_MARKS[w].rank) ? r.checks.state : w),
    null,
  )
  const ciLine =
    runList.length === 0
      ? null
      : fullLine(
          listPart('ci', [
            runList.map(r => runPiece(r, Infinity, 2)),
            runList.map(r => runPiece(r, 24, 1)),
            runList.map(r => runPiece(r, 12, 1)),
            runList.map(r => runPiece(r, 12, 0)),
            [countPiece(runList.length, undefined, ...(worstRun ? [checksPart(worstRun, CHECK_MARKS[worstRun].mark)] : []))],
          ]),
        )
  return { prLine, ciLine }
}
