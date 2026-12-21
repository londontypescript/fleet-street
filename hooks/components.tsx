import type { Elements, RenderChildren, RenderInput } from 'claude-code'

import type { Piece, Width } from './layout'
import { piecesWidth } from './layout'

// The banner's ui.render input, and what a row is drawn with beside $ (which validate wants passed on its own):
// the surface's elements, the time, the │ between entries, how a line is measured, and the list rows' layout.
export type BannerEvent = RenderInput<'AbovePrompt'>
type Table = Elements[BannerEvent['surface']]
export type Kit = {
  e: BannerEvent
  Box: Table['Box']
  Button: Table['Button']
  Text: Table['Text']
  t: number
  sep: RenderChildren
  scale: number
  fits: (w: Width) => boolean
  span: (ms: number) => string
}
export type Draw = Kit & ReturnType<typeof listParts>

export const listParts = ({ Box, Button, Text, sep, fits }: Pick<Kit, 'Box' | 'Button' | 'Text' | 'sep' | 'fits'>) => {
  // A pressable part (a PR's title) is a plain button: it reads as text and shows it's pressable on hover.
  const drawPieces = (pieces: Piece[]) =>
    pieces.flatMap((p, i) => {
      const piece = (
        <Box key={p.key} flexWrap="nowrap" alignItems="center" columnGap={1}>
          {p.parts.map((x, j) =>
            x.press ? (
              <Button key={`${p.key}:${j}`} label={x.text} plain dimColor={x.dim} onPress={x.press} />
            ) : (
              <Text key={`${p.key}:${j}`} color={x.color} dimColor={x.dim}>
                {x.text}
              </Text>
            ),
          )}
        </Box>
      )
      return i === 0 ? [piece] : [sep, piece]
    })
  // The first layout that fits, its label on the left and its entries in columns across the rest of the width,
  // each centred in its own with the │ between them. The spare width is shared evenly between the columns, so
  // a longer entry gets a wider one.
  const listPart = (label: string, layouts: Piece[][]) => {
    const fit = layouts.find(ps => fits(piecesWidth(label, ps)))
    if (!fit) return null
    return (
      <Box width="100%" flexWrap="nowrap" alignItems="center" columnGap={1}>
        <Text bold>{label}</Text>
        {fit.flatMap((p, i) => {
          const column = (
            <Box key={`c:${p.key}`} flexGrow={1} flexWrap="nowrap" justifyContent="center">
              {drawPieces([p])}
            </Box>
          )
          return i === 0 ? [column] : [sep, column]
        })}
      </Box>
    )
  }
  const fullLine = (part: RenderChildren | null) =>
    part ? (
      <Box width="100%" flexWrap="nowrap">
        {part}
      </Box>
    ) : null
  return { listPart, fullLine }
}
