import { cells } from './format'

// A line's width as the banner measures it: its text in cells, and its gap columns.
export type Width = { text: number; gaps: number }

// The list rows (subs, ag, bg, wt, pr, ci) are drawn only when they have something. Each is a label and its entries,
// squeezed one step at a time until the row fits, and left out when even the last step doesn't.
export type Part = { text: string; color?: string; dim?: boolean; press?: () => void }
export type Piece = { key: string; parts: Part[] }
// The label, then each entry with the gap before it, its parts with a gap between each, and each │ with the
// gap after it.
export const piecesWidth = (label: string, pieces: Piece[]): Width => ({
  text: cells(label) + pieces.reduce((w, p) => w + p.parts.reduce((n, x) => n + cells(x.text), 0), 0) + Math.max(0, pieces.length - 1),
  gaps:
    pieces.reduce((w, p) => w + 1 + p.parts.length - 1, 0) +
    Math.max(0, pieces.length - 1),
})
// The first k entries and a piece standing for the rest, k from all but one down to one.
export const firstAndRest = (pieces: Piece[], rest: (hidden: Piece[]) => Piece) =>
  Array.from({ length: Math.max(0, pieces.length - 1) }, (_, i) => {
    const k = pieces.length - 1 - i
    return [...pieces.slice(0, k), rest(pieces.slice(k))]
  })
export const countPiece = (n: number, color: string | undefined, ...more: Part[]): Piece => ({
  key: 'count',
  parts: [{ text: `×${n}`, color }, ...more],
})
