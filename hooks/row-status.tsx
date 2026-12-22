import type { EngineInterface } from 'claude-code'

import type { DiffState, NowPlaying } from '../types'
import type { Draw } from './components'
import { DAYS, MONTHS, cells, fmtElapsed, truncate } from './format'
import type { Part, Width } from './layout'
import { openMusic } from './music'

export function statusRow(
  $: EngineInterface,
  { e, Box, Button, Text, t, scale }: Draw,
  {
    started,
    workOn,
    diffState,
    onBranch,
    mainBranch,
    playing,
  }: {
    started: number | null
    workOn: boolean
    diffState: DiffState | null
    onBranch: string | null
    mainBranch: string
    playing: NowPlaying | null
  },
) {
  // Row 3: the branch with its diff against the main branch beside it (`8 files +152 −32`, uncommitted work
  // included), the track Apple Music is playing (`♪ Song — Artist`) or else the date and time
  // (`Sat 25 Oct 18:42`), and the session time on the right. With a diff the track or the date sits on the
  // right beside the time, away from the diff; without one it's centred. The track is cut to the room left.
  // When the row runs out of room the date is left out (keeping the time), then the middle (a track under 16
  // cells), then the diff.
  const elapsed = started !== null ? fmtElapsed(t - started) : null
  const diffShown = workOn && diffState?.kind === 'ok' && !diffState.clean
  const filesText = diffState?.kind === 'ok' ? `${diffState.files} ${diffState.files === 1 ? 'file' : 'files'}` : ''
  const diffNumbers = diffState?.kind === 'ok' ? [`+${diffState.added}`, `−${diffState.deleted}`] : []
  const branchText = onBranch ? `⎇ ${onBranch}` : ''
  // Whether the diff is drawn: the file count and the lines, or none.
  type DiffShape = 'files' | null
  // The branch, and with the diff two columns and its parts a column apart; `time 26m`. Centred, the middle
  // has both sides take the wider one's columns, so it sits at the true centre: two sides, a column either
  // side of the middle, and the middle. On the right, it's the left side, a column, the middle, two columns
  // and the time.
  // A branch other than the main one is bold, which a desktop draws wider than its usual share: it's counted
  // at full width, like the gaps.
  const leftWidth = (d: DiffShape): Width => {
    const shown = d === null ? [] : [filesText, ...diffNumbers]
    const boldBranch = onBranch !== null && onBranch !== mainBranch
    return {
      text: (boldBranch ? 0 : cells(branchText)) + shown.reduce((w, x) => w + cells(x), 0),
      gaps: (boldBranch ? cells(branchText) : 0) + (shown.length === 0 ? 0 : shown.length - 1 + (onBranch ? 2 : 0)),
    }
  }
  const rightWidth: Width = { text: elapsed ? 4 + cells(elapsed) : 0, gaps: elapsed ? 1 : 0 }
  const columns = (w: Width) => Math.ceil(w.text * scale) + w.gaps
  const sideColumns = (d: DiffShape) => Math.max(columns(leftWidth(d)), columns(rightWidth))
  // The columns a middle has around it: beside a diff it's on the right, else centred.
  const aroundMiddle = (d: DiffShape) => (d === null ? 2 * sideColumns(d) + 2 : columns(leftWidth(d)) + 1 + 2 + columns(rightWidth))
  // The middle's shapes beside a diff shape, widest first: each its parts a column apart. The track is cut to
  // the cells left around it, less its mark (two cells: it's counted wide) and the gap after it; under 16
  // cells, none.
  // A desktop pads a button a column each side for its hover outline: the clickable track takes them too.
  const buttonPadding = e.surface === 'terminal' ? 0 : 2
  const clock = new Date(t)
  const hhmm = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`
  // The track in so many cells: the title cut first, keeping the artist whole while the title keeps 8 cells;
  // narrower than that, the artist is cut too.
  const trackIn = (room: number) => {
    if (!playing) return ''
    if (!playing.artist) return truncate(playing.title, room)
    const by = ` — ${playing.artist}`
    if (cells(playing.title) + cells(by) <= room) return `${playing.title}${by}`
    if (room - cells(by) >= 8) return `${truncate(playing.title, room - cells(by))}${by}`
    return `${truncate(playing.title, 8)} — ${truncate(playing.artist, room - 8 - 3)}`
  }
  const middleShapes = (d: DiffShape): Part[][] => {
    if (!playing) {
      return [[{ text: `${DAYS[clock.getDay()]} ${clock.getDate()} ${MONTHS[clock.getMonth()]}`, dim: true }, { text: hhmm }], [{ text: hhmm }]]
    }
    const room = Math.floor((e.props.bodyColumns - aroundMiddle(d) - 1 - buttonPadding) / scale) - cells('♪')
    return room >= 16
      ? [
          [
            { text: '♪', color: 'magenta' },
            { text: trackIn(room), press: () => openMusic($) },
          ],
        ]
      : []
  }
  const middleWidth = (m: Part[] | null): Width =>
    m ? { text: m.reduce((w, x) => w + cells(x.text), 0), gaps: m.length - 1 + (m.some(x => x.press) ? buttonPadding : 0) } : { text: 0, gaps: 0 }
  const row3Fits = (d: DiffShape, m: Part[] | null) => {
    if (m === null) return columns(leftWidth(d)) + 1 + columns(rightWidth) <= e.props.bodyColumns
    const mid = middleWidth(m)
    return aroundMiddle(d) + mid.text * scale + mid.gaps <= e.props.bodyColumns
  }
  const row3Fit = [
    ...(diffShown
      ? [...middleShapes('files').map(m => ({ diff: 'files' as DiffShape, middle: m })), { diff: 'files' as DiffShape, middle: null }]
      : middleShapes(null).map(m => ({ diff: null as DiffShape, middle: m }))),
    { diff: null, middle: null },
  ].find(c => row3Fits(c.diff, c.middle)) ?? { diff: null, middle: null }
  const middlePart = row3Fit.middle ? (
    <Box flexWrap="nowrap" columnGap={1}>
      {row3Fit.middle.map((x, i) =>
        x.press ? (
          <Button key={`mid:${i}`} label={x.text} plain dimColor={x.dim} onPress={x.press} />
        ) : (
          <Text key={`mid:${i}`} color={x.color} dimColor={x.dim}>
            {x.text}
          </Text>
        ),
      )}
    </Box>
  ) : null
  const diffPart = row3Fit.diff ? (
    <Box flexWrap="nowrap" columnGap={1}>
      <Text dimColor>{filesText}</Text>
      <Text color="green">{diffNumbers[0]}</Text>
      <Text color="red">{diffNumbers[1]}</Text>
    </Box>
  ) : null
  const branchPart =
    onBranch || diffPart ? (
      <Box flexWrap="nowrap" columnGap={2}>
        {/* Clipped, never wrapped, should the estimate still fall short. */}
        {onBranch ? (
          <Text color={onBranch === mainBranch ? 'green' : 'yellow'} bold={onBranch !== mainBranch} wrap="truncate-end">
            {branchText}
          </Text>
        ) : null}
        {diffPart}
      </Box>
    ) : null
  const timePart = elapsed ? (
    <Box columnGap={1}>
      <Text bold>time</Text>
      <Text>{elapsed}</Text>
    </Box>
  ) : null
  const side = sideColumns(row3Fit.diff)
  const statusLine =
    middlePart && row3Fit.diff ? (
      <Box width="100%" flexWrap="nowrap" justifyContent="space-between" columnGap={1}>
        {branchPart}
        <Box flexWrap="nowrap" columnGap={2}>
          {middlePart}
          {timePart}
        </Box>
      </Box>
    ) : middlePart ? (
      <Box width="100%" flexWrap="nowrap" columnGap={1}>
        <Box width={side} flexShrink={0} flexWrap="nowrap">
          {branchPart}
        </Box>
        <Box flexGrow={1} flexWrap="nowrap" justifyContent="center">
          {middlePart}
        </Box>
        <Box width={side} flexShrink={0} flexWrap="nowrap" justifyContent="flex-end">
          {timePart}
        </Box>
      </Box>
    ) : branchPart || timePart ? (
      <Box width="100%" flexWrap="nowrap" justifyContent="space-between" columnGap={1}>
        {branchPart ?? <Box />}
        {timePart}
      </Box>
    ) : null
  return statusLine
}
