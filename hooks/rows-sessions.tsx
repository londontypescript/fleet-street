import type { EngineInterface } from 'claude-code'

import type { RecentSession, SubSession } from '../types'
import type { Draw } from './components'
import { fmtAgo, truncate } from './format'
import type { Part, Piece } from './layout'
import { openSession } from './open'

// Each recent session's cell takes the same share of the row; the gaps between them take the rest.
const CELL_PERCENT = 32
// A cell's frame: a rounded border and a column of padding on each side.
const CELL_FRAME = 4

export function subsRow($: EngineInterface, { t, listPart, fullLine }: Draw, subList: SubSession[] | null) {
  // subs: the desktop sessions this one started, those needing the person first, each by its name with a mark
  // for what it's doing and how long since it last did anything; one busy in the background says with what
  // (`◐ gu-port 1x ag 2x bg`). Clicking a name opens the session. Squeezed: names cut to 24, then 12, then
  // counted by what they're doing (`● 3 working │ ◐ 1 background │ ○ 2 waiting │ ⚠ 1 needs you`), then
  // tighter (`●3 ◐1 ○2 ⚠1`).
  const SUB_GROUPS = [
    { status: 'working', mark: '●', word: 'working', color: 'cyan' },
    { status: 'background', mark: '◐', word: 'background', color: 'cyan' },
    { status: 'waiting', mark: '○', word: 'waiting', color: undefined },
    { status: 'needsYou', mark: '⚠', word: 'needs you', color: 'red' },
  ] as const
  const subMark = (status: SubSession['status']): Part => {
    const g = SUB_GROUPS.find(x => x.status === status)
    return { text: g?.mark ?? '○', color: g?.color, dim: g?.color === undefined }
  }
  const subsOrdered = [...(subList ?? [])].sort((a, b) => Number(b.status === 'needsYou') - Number(a.status === 'needsYou'))
  const subPiece = (x: SubSession, max: number): Piece => ({
    key: x.id,
    parts: [
      subMark(x.status),
      { text: truncate(x.name, max), press: () => openSession($, x.link) },
      ...(x.status === 'background'
        ? [x.ag ? `${x.ag}x ag` : '', x.bg ? `${x.bg}x bg` : ''].filter(Boolean).map(text => ({ text, color: 'cyan' }))
        : []),
      { text: fmtAgo(t - x.lastAt), dim: true },
    ],
  })
  const subGroups = SUB_GROUPS.map(g => ({ ...g, n: subsOrdered.filter(x => x.status === g.status).length })).filter(g => g.n > 0)
  const subsLine =
    subsOrdered.length === 0
      ? null
      : fullLine(
          listPart('subs', [
            subsOrdered.map(x => subPiece(x, Infinity)),
            subsOrdered.map(x => subPiece(x, 24)),
            subsOrdered.map(x => subPiece(x, 12)),
            subGroups.map(g => ({
              key: `g:${g.status}`,
              parts: [subMark(g.status), { text: `${g.n} ${g.word}`, color: g.status === 'needsYou' ? g.color : undefined }],
            })),
            [{ key: 'tight', parts: subGroups.map(g => ({ ...subMark(g.status), text: `${g.mark}${g.n}` })) }],
          ]),
        )
  return subsLine
}

export function recentRow(
  $: EngineInterface,
  { e, Box, Button, Text, t }: Draw,
  { sessionsOn, sessions }: { sessionsOn: boolean; sessions: RecentSession[] | null },
) {
  // Recent sessions: three equal rounded cells spread edge to edge, each with its title and age
  // together in the middle. The terminal cuts a title to the cell's columns; a desktop draws a proportional
  // font narrower than its cells, so there the cell gets the whole title and clips only true overflow.
  const cellColumns = Math.floor((e.props.bodyColumns * CELL_PERCENT) / 100)
  const recentLine =
    !sessionsOn || sessions === null ? null : sessions.length === 0 ? (
      <Text dimColor>recent: no sessions found</Text>
    ) : cellColumns >= 16 ? (
      <Box width="100%" flexWrap="nowrap" justifyContent="space-between">
        {sessions.map(s => {
          const ago = fmtAgo(t - s.updatedAt)
          const title = e.surface === 'terminal' ? truncate(s.title, cellColumns - CELL_FRAME - 1 - ago.length) : s.title
          return (
            <Box
              key={s.id}
              width={`${CELL_PERCENT}%`}
              flexWrap="nowrap"
              justifyContent="center"
              columnGap={1}
              borderStyle="round"
              borderColor="gray"
              hover={{ borderColor: 'white' }}
              paddingX={1}
            >
              <Box flexShrink={1} overflow="hidden">
                <Button key={`o:${s.id}`} label={title} plain dimColor onPress={() => openSession($, s.link)} />
              </Box>
              <Box flexShrink={0}>
                <Text dimColor>{ago}</Text>
              </Box>
            </Box>
          )
        })}
      </Box>
    ) : null
  return recentLine
}
