import type { EngineInterface } from 'claude-code'

import { configRoot } from './shared'

// Tools whose call waits on the person: a question, a plan to approve, a session offered rather than started.
const asksPerson = (tool: { name?: unknown; input?: { initiation?: unknown } }) =>
  tool.name === 'AskUserQuestion' ||
  tool.name === 'ExitPlanMode' ||
  (typeof tool.name === 'string' && tool.name.endsWith('__start_session') && tool.input?.initiation === 'offer')

// A transcript left untouched this long isn't mid-turn whatever its end says: its session stopped without
// closing the turn (the app quit). A tool call that runs longer reads as waiting.
const TURN_STALE_MS = 30 * 60_000
// The end of a transcript is enough to tell where its turn stands; when the end is one entry too large to
// read whole (a big tool result), more of it is read, up to what a command's output may hold (4 MiB).
const TRANSCRIPT_TAILS = [64 * 1024, 1024 * 1024, 4 * 1024 * 1024 - 1024]

type Turn = 'running' | 'asking' | 'ended'
// What a transcript's lines are read for: each entry is a JSON line, its message's content text or blocks.
type Block = { type?: unknown; text?: unknown; id?: unknown; tool_use_id?: unknown; name?: unknown; input?: { initiation?: unknown } }
type Entry = { type?: unknown; subtype?: unknown; message?: { stop_reason?: unknown; content?: string | (Block | null)[] } }
// What each sub-session's transcript said, kept until the file changes; where each transcript is, once found.
export const turns = new Map<string, { mtimeMs: number; size: number; turn: Turn | null }>()
const transcripts = new Map<string, string>()
const transcriptMisses = new Map<string, number>()

// Where a session's transcript is: <config>/projects/<its folder, each character other than a letter or a
// digit made a dash>/<id>.jsonl, else searched for in every project folder (a long path's folder is named
// otherwise), at most once a minute.
async function transcriptPath($: EngineInterface, cliId: string, cwd: string) {
  const known = transcripts.get(cliId)
  if (known) return known
  const config = await configRoot($)
  if (config === null) return null
  const projects = `${config}/projects`
  const guess = `${projects}/${cwd.replace(/[^A-Za-z0-9]/g, '-')}/${cliId}.jsonl`
  let found = (await $.fs.exists(guess)) ? guess : null
  if (found === null && Date.now() - (transcriptMisses.get(cliId) ?? 0) >= 60_000) {
    transcriptMisses.set(cliId, Date.now())
    for (const d of await $.fs.list(projects).catch(() => [])) {
      const path = `${projects}/${d.name}/${cliId}.jsonl`
      if (d.kind === 'dir' && (await $.fs.exists(path))) {
        found = path
        break
      }
    }
  }
  if (found) transcripts.set(cliId, found)
  return found
}

// stale: a turn that reads as mid-turn but whose transcript has been still too long; it's no longer running.
export async function transcriptTurn($: EngineInterface, cliId: string, cwd: string): Promise<{ turn: Turn | null; stale: boolean } | null> {
  const path = await transcriptPath($, cliId, cwd)
  if (!path) return null
  const stat = await $.fs.stat(path).catch(() => undefined)
  if (!stat) return null
  let cached = turns.get(cliId)
  if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
    const turn = await readTurn($, path, stat.size)
    // A read that failed is tried again next time, not kept.
    if (turn === undefined) return null
    cached = { mtimeMs: stat.mtimeMs, size: stat.size, turn }
    turns.set(cliId, cached)
  }
  const stale = cached.turn === 'running' && Date.now() - cached.mtimeMs >= TURN_STALE_MS
  return { turn: stale ? 'ended' : cached.turn, stale }
}

// The turn the end of a transcript tells, read with tail and more of it while it tells nothing (its last entry
// is cut); where there's no tail (Windows) the whole file is read. undefined when it can't be read.
async function readTurn($: EngineInterface, path: string, size: number): Promise<Turn | null | undefined> {
  for (const bytes of TRANSCRIPT_TAILS) {
    const tail = await $.process.run(['tail', '-c', String(bytes), path], { timeoutMs: 5000 }).catch(() => null)
    if (tail === null || tail.exitCode !== 0) break
    if (tail.isStdoutTruncated) return undefined
    const turn = turnOf(tail.stdout)
    if (turn !== null || size <= bytes) return turn
  }
  const text = await $.fs.read(path).catch(() => null)
  return text === null ? undefined : turnOf(text)
}

// Where a transcript's last turn stands. Read in order: a tool call stays open until its result comes, and
// the stop hooks' summary closes the turn, as does a reply with no tool call or the person's interruption. A
// turn with an open call that asks the person is held on them (it may have been made beside others, whose
// results come after it); otherwise the last entry that tells decides: a closing one ends the turn, anything
// else (a tool call, its result, a prompt) is mid-turn. The first line may be cut, and is skipped.
const turnOf = (text: string): Turn | null => {
  const open = new Map<unknown, Block>()
  let turn: Turn | null = null
  for (const line of text.split('\n')) {
    let e: Entry
    try {
      e = JSON.parse(line) as Entry
    } catch {
      continue
    }
    const content = e.message?.content
    if (e.type === 'system' && e.subtype === 'stop_hook_summary') {
      open.clear()
      turn = 'ended'
    } else if (e.type === 'assistant') {
      const tools = Array.isArray(content) ? content.filter((c): c is Block => c?.type === 'tool_use') : []
      for (const tool of tools) if (typeof tool.id === 'string') open.set(tool.id, tool)
      turn = e.message?.stop_reason === 'end_turn' && tools.length === 0 ? 'ended' : 'running'
    } else if (e.type === 'user') {
      const results = Array.isArray(content) ? content.filter((c): c is Block => c?.type === 'tool_result') : []
      for (const r of results) open.delete(r.tool_use_id)
      const said = typeof content === 'string' ? content : Array.isArray(content) ? content.map(c => c?.text ?? '').join('') : ''
      if (said.startsWith('[Request interrupted by user')) {
        open.clear()
        turn = 'ended'
      } else {
        turn = 'running'
      }
    }
  }
  return turn === 'running' && [...open.values()].some(asksPerson) ? 'asking' : turn
}
