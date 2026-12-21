import type { EngineInterface } from 'claude-code'

import type { PrState, RepoName } from '../types'
import type { Draw } from './components'
import { cells, truncate } from './format'
import type { Width } from './layout'
import { openUrl } from './open'
import { BAR_WIDTH, filledCells } from './usage'

export function topRow($: EngineInterface, { e, Box, Button, Text, fits }: Draw, { workOn, prState, repo }: { workOn: boolean; prState: PrState | null; repo: RepoName | null }) {
  // Row 1: the repository on the left (`londontypescript/fleet-street`, the owner bold and the name a link to the
  // repository on GitHub, the folder after it when that's named otherwise) and the milestone being worked on on the right: its title, a bar of its issues closed, the count
  // and the headline of its description (`0.2.0 ██░░░░ 3/22 Agent rules and the merge loop`), the title blue like
  // the bar. Clicking the headline opens it on GitHub. When the row runs out of room the owner and the folder are left out,
  // then the headline is cut, then left out, then the milestone's bar, then the milestone.
  const ms = workOn && prState?.kind === 'ok' ? (prState.milestone ?? null) : null
  const msStale = prState?.kind === 'ok' && prState.stale
  const msCount = ms ? `${ms.closed}/${ms.total}` : ''
  const headline = ms?.headline ?? ''
  // How much of the milestone is drawn: with or without its bar, and its headline cut to so many cells (0: none).
  type MsShape = { bar: boolean; headline: number } | null
  const headlineText = (shape: MsShape) => (shape && shape.headline > 0 ? truncate(headline, shape.headline) : '')
  const msWidth = (shape: MsShape): Width => {
    if (!ms || !shape) return { text: 0, gaps: 0 }
    const h = headlineText(shape)
    return {
      text: 2 + cells(ms.title) + (shape.bar ? BAR_WIDTH : 0) + cells(msCount) + cells(h),
      gaps: 2 + (shape.bar ? 1 : 0) + (h ? 1 : 0),
    }
  }
  // The owner and the name a slash apart with no gap, the folder after a `·`. The owner is bold, which a desktop
  // draws wider than its usual share: it's counted at full width, like the gaps.
  const repoWidth = (full: boolean): Width =>
    repo
      ? {
          text: cells(repo.name) + (full && repo.folder ? 1 + cells(repo.folder) : 0),
          gaps: (full && repo.owner ? cells(repo.owner) + 1 : 0) + (full && repo.folder ? 2 : 0),
        }
      : { text: 0, gaps: 0 }
  const msShapes: MsShape[] = ms
    ? [
        ...(headline ? [Infinity, 32, 16].map(h => ({ bar: true, headline: h })) : []),
        { bar: true, headline: 0 },
        { bar: false, headline: 0 },
      ]
    : []
  const topFit = [
    ...msShapes.slice(0, 1).map(shape => ({ full: true, ms: shape })),
    ...(msShapes.length === 0 ? [{ full: true, ms: null }] : []),
    ...msShapes.map(shape => ({ full: false, ms: shape })),
    { full: false, ms: null },
  ].find(c => {
    const l = repoWidth(c.full)
    const r = msWidth(c.ms)
    return fits({ text: l.text + r.text, gaps: l.gaps + r.gaps + 1 })
  }) ?? { full: false, ms: null }
  const msFilled = ms ? filledCells(ms.total === 0 ? 0 : (ms.closed / ms.total) * 100) : 0
  const msHeadline = headlineText(topFit.ms)
  const msPart =
    ms && topFit.ms ? (
      <Box flexShrink={1} flexWrap="nowrap" columnGap={1}>
        <Text bold>ms</Text>
        <Text color="cyan" dimColor={msStale}>
          {ms.title}
        </Text>
        {topFit.ms.bar ? (
          <Box>
            <Text color="cyan" dimColor={msStale}>
              {'█'.repeat(msFilled)}
            </Text>
            <Text color="gray">{'█'.repeat(BAR_WIDTH - msFilled)}</Text>
          </Box>
        ) : null}
        <Text dimColor={msStale}>{msCount}</Text>
        {/* A desktop pads a button for its hover outline; pulled into the padding, the text ends at the rule's end. */}
        {msHeadline ? (
          <Box marginRight={e.surface === 'terminal' ? 0 : -1}>
            <Button key="ms-headline" label={msHeadline} plain dimColor={msStale} onPress={() => openUrl($, ms.url)} />
          </Box>
        ) : null}
      </Box>
    ) : null
  // It keeps its width beside the milestone, which fits around it; alone and too wide, it's clipped (the link's
  // hover outline with it, so only then). A desktop pads the link for its hover outline: pulled into the
  // padding, the name meets the slash.
  const repoUrl = repo?.owner ? `https://github.com/${repo.owner}/${repo.name}` : null
  const repoClipped = !topFit.ms && !fits(repoWidth(false))
  const repoPart = repo ? (
    <Box flexShrink={topFit.ms ? 0 : 1} flexWrap="nowrap" columnGap={1}>
      <Box flexWrap="nowrap" overflow={repoClipped ? 'hidden' : undefined}>
        {topFit.full && repo.owner ? <Text bold>{repo.owner}/</Text> : null}
        {repoUrl ? (
          <Box marginLeft={e.surface === 'terminal' || !(topFit.full && repo.owner) ? 0 : -1}>
            <Button key="repo" label={repo.name} plain dimColor onPress={() => openUrl($, repoUrl)} />
          </Box>
        ) : (
          <Text dimColor wrap="truncate-end">
            {repo.name}
          </Text>
        )}
      </Box>
      {topFit.full && repo.folder ? <Text dimColor>·</Text> : null}
      {topFit.full && repo.folder ? <Text dimColor>{repo.folder}</Text> : null}
    </Box>
  ) : null
  // A light rule under it makes it the banner's header. Twice the columns of dashes cover a desktop's
  // proportional text; they stay on one line that runs past the edge, clipped there to the column (wrapped,
  // they'd stop short by part of a dash; a truncating Text would add a `…`).
  const topLine =
    repoPart || msPart ? (
      <Box width="100%" flexDirection="column">
        <Box width="100%" flexWrap="nowrap" justifyContent="space-between" columnGap={1}>
          {repoPart ?? <Box />}
          {msPart}
        </Box>
        <Box width="100%" height={1} flexWrap="nowrap" overflow="hidden">
          <Box flexShrink={0}>
            <Text color="gray">{'─'.repeat(e.props.bodyColumns * 2)}</Text>
          </Box>
        </Box>
      </Box>
    ) : null
  return topLine
}
