import type { BgTask, Subagent } from '../types'
import type { Draw } from './components'
import { truncate } from './format'
import type { Part, Piece } from './layout'
import { countPiece, firstAndRest } from './layout'

// The colour of an agent's model and effort on the ag row.
const MODEL_COLOR = '#f28c28'

// How a subagent's status is drawn, and which wins when one mark stands for several.
const AGENT_MARKS: Record<Subagent['status'], { mark: string; color: string | undefined; rank: number }> = {
  failed: { mark: '✗', color: 'red', rank: 4 },
  killed: { mark: '✗', color: 'red', rank: 4 },
  running: { mark: '●', color: 'cyan', rank: 3 },
  pending: { mark: '○', color: undefined, rank: 2 },
  waiting: { mark: '○', color: undefined, rank: 2 },
  idle: { mark: '○', color: undefined, rank: 1 },
  completed: { mark: '✓', color: 'green', rank: 0 },
}

export function agRow({ t, span, listPart, fullLine }: Draw, subagents: Subagent[], bg: BgTask[]) {
  // ag: the subagents, and the background runs of another provider's agent (ChatGPT Sol through Codex), each
  // with its description, model and effort, a mark for where it stands, and how long it has run.
  type Act = { key: string; label: string; model?: string; status: keyof typeof AGENT_MARKS; ms: number }
  const acts: Act[] = [
    ...subagents.map(a => ({
      key: a.id,
      label: a.description,
      model: a.model,
      status: a.status,
      ms: (a.endedAt ?? t) - a.firstSeen,
    })),
    ...bg.filter(b => b.model).map(b => ({ key: b.id, label: b.label, model: b.model, status: 'running' as const, ms: t - b.startedAt })),
  ]
  const markPart = (status: keyof typeof AGENT_MARKS): Part => ({
    text: AGENT_MARKS[status].mark,
    color: AGENT_MARKS[status].color,
    dim: AGENT_MARKS[status].color === undefined,
  })
  const worstOf = (list: Act[]) =>
    list.reduce<keyof typeof AGENT_MARKS>((w, a) => (AGENT_MARKS[a.status].rank > AGENT_MARKS[w].rank ? a.status : w), 'completed')
  const actPiece = (a: Act, max: number | null): Piece => ({
    key: a.key,
    parts: [
      ...(max === null ? [] : [{ text: truncate(a.label, max) }]),
      ...(a.model ? [{ text: a.model, color: MODEL_COLOR }] : []),
      markPart(a.status),
      { text: span(a.ms), dim: true },
    ],
  })
  // Grouped by model when the entries no longer fit: `Opus High ×2 ●`.
  const byModel = new Map<string, Act[]>()
  for (const a of acts) byModel.set(a.model ?? 'agent', [...(byModel.get(a.model ?? 'agent') ?? []), a])
  const agLine =
    acts.length === 0
      ? null
      : fullLine(
          listPart('ag', [
            acts.map(a => actPiece(a, Infinity)),
            acts.map(a => actPiece(a, 24)),
            acts.map(a => actPiece(a, 12)),
            acts.map(a => actPiece(a, null)),
            [...byModel].map(([model, list]) => ({
              key: `m:${model}`,
              parts: [{ text: `${model} ×${list.length}`, color: MODEL_COLOR }, markPart(worstOf(list))],
            })),
            [countPiece(acts.length, undefined, markPart(worstOf(acts)))],
          ]),
        )
  return agLine
}

export function bgRow({ t, span, listPart, fullLine }: Draw, bg: BgTask[]) {
  // bg: background shells and monitors, by the description their call gave, with how long each has run.
  const plain = bg.filter(b => !b.model)
  const taskPiece = (b: BgTask, max: number): Piece => ({
    key: b.id,
    parts: [
      { text: truncate(b.label, max), color: 'magenta' },
      { text: span(t - b.startedAt), dim: true },
    ],
  })
  const bgLine =
    plain.length === 0
      ? null
      : fullLine(
          listPart('bg', [
            plain.map(b => taskPiece(b, Infinity)),
            plain.map(b => taskPiece(b, 32)),
            plain.map(b => taskPiece(b, 16)),
            ...firstAndRest(
              plain.map(b => taskPiece(b, 16)),
              hidden => ({ key: 'more', parts: [{ text: `+${hidden.length}`, color: 'magenta' }] }),
            ),
            [countPiece(plain.length, 'magenta', { text: span(t - Math.min(...plain.map(b => b.startedAt))), dim: true })],
          ]),
        )
  return bgLine
}
