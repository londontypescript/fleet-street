import type { On, PluginState, RenderElement, RenderPropsOf } from 'claude-code'
import type { Engine } from 'claude-code/testing'

export type State = PluginState['fleet-street']

// What the banner draws from before anything has happened.
const EMPTY: State = {
  limits: [],
  context: null,
  lastResponseAt: null,
  now: 0,
  timerStart: null,
  away: null,
  worktrees: [],
  branch: null,
  bgTasks: [],
  agents: [],
  recent: null,
  subs: null,
  repoName: null,
  nowPlaying: null,
  sessionsShown: null,
  prs: null,
  diff: null,
}

// The banner drawn from this state, whatever the plugin's hooks have gathered. The state's `now` wins over the real
// time while it's later, so a time far ahead makes every age and countdown exact.
const NOW = new Date(2100, 0, 2, 18, 42).getTime()
export const ago = (minutes: number) => NOW - minutes * 60_000
export const drawFrom = (on: On, state: Partial<State>) => {
  const values: State = { ...EMPTY, now: NOW, ...state }
  on('state.get', { plugin: 'fleet-street' }, (_, e) => ({ value: { value: values[e.key], version: 1 } }))
}

const props = (bodyColumns: number): RenderPropsOf['AbovePrompt'] => {
  // Named first, as a Claude Code from before the band could collapse has no `isCollapsed` in its types.
  const band = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns, scroll: { offset: 0, bodyRows: 40 }, view: {} }
  return band
}
export const mountBanner = ($: Engine, surface: 'terminal' | 'desktop', columns: number) =>
  $.ui.mount({ plugin: 'fleet-street', surface, component: 'AbovePrompt', props: props(columns) })

const isElement = (node: unknown): node is { type: string; props: Record<string, unknown>; children?: unknown[] } =>
  typeof node === 'object' && node !== null && 'type' in node
// The pieces of text an element shows, left to right: a Text's words, a Button's label.
const textsOf = (node: unknown): string[] => {
  if (!isElement(node)) return []
  if (node.type === 'Text') return [(node.children ?? []).join('')]
  if (node.type === 'Button') return [String(node.props.label)]
  return (node.children ?? []).flatMap(textsOf)
}

// The banner's rows as text, top to bottom, their pieces a space apart. A bar reads as BAR, and the rule under the
// top row is left out.
export const rowsOf = (tree: RenderElement): string[] =>
  (isElement(tree) ? (tree.children ?? []) : [])
    .map(row =>
      textsOf(row)
        .filter(text => !text.startsWith('─'))
        .join(' ')
        .replace(/█+( █+)?/g, 'BAR'),
    )
    .filter(row => row !== '')

// The bars an element draws, left to right, each its pieces of so many cells of a colour: the filled part, then the rest.
type BarPart = [cells: number, color: unknown]
export const barsOf = (node: unknown): BarPart[][] => {
  if (!isElement(node)) return []
  const parts = (node.children ?? []).flatMap((child): BarPart[] => {
    const text = isElement(child) && child.type === 'Text' ? textsOf(child).join('') : ''
    return isElement(child) && /^█+$/.test(text) ? [[text.length, child.props.color]] : []
  })
  return parts.length > 0 ? [parts] : (node.children ?? []).flatMap(barsOf)
}

const WIDEST = 260
// Every shape one row takes as the banner narrows from wide to nothing, each once, in the order they come;
// undefined where the row isn't drawn.
export const shapesOf = async ($: Engine, isRow: (row: string) => boolean) => {
  const ui = await mountBanner($, 'terminal', WIDEST)
  const shapes: (string | undefined)[] = []
  for (let columns = WIDEST; columns > 0; columns--) {
    await ui.redraw(props(columns))
    const shape = rowsOf(await ui.drawn()).find(isRow)
    if (shapes.length === 0 || shape !== shapes.at(-1)) shapes.push(shape)
  }
  await ui.unmount()
  return shapes
}
