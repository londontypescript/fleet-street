import { truncate } from './format'

const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
// Effort levels as the banner shortens them.
const EFFORT_SHORT: Record<string, string> = { low: 'Low', medium: 'Med', high: 'High', xhigh: 'XHigh', max: 'Max' }
// A model by its family: claude-opus-5-5 → Opus, gpt-6.1-sol → Sol; anything else cut to 10.
const modelFamily = (model: string) => {
  const claude = /(opus|sonnet|haiku|fable)/i.exec(model)?.[1]
  if (claude) return capitalise(claude)
  const gpt = /gpt-[\d.]+-([a-z]+)/i.exec(model)?.[1]
  return gpt ? capitalise(gpt) : truncate(model, 10)
}
// 'Opus High', 'Sonnet Med', or the family alone until the effort is known; undefined until the model is.
export const modelLabel = (model: string | undefined, effort: string | undefined) =>
  model === undefined ? undefined : effort ? `${modelFamily(model)} ${EFFORT_SHORT[effort] ?? effort}` : modelFamily(model)

// A run of another provider's agent through the Codex CLI (codex-locked, or codex exec): its model from
// -m/--model and its effort from model_reasoning_effort, as 'Sol High'; undefined for any other command. Each
// part of a compound command is looked at on its own, so `git commit -m x && codex exec ...` reads codex's -m.
// A command line split into the commands it runs, each as its words, the shell's way as far as this needs:
// quotes keep a word together and are removed, a backslash keeps the next character (inside double quotes, the
// characters the shell lets it), and ; & && || | and
// newlines outside quotes end a command (but not the & of a redirection such as 2>&1). Heredoc bodies and
// comments are left out: they are text, and an apostrophe in one would otherwise open a quote.
const HEREDOC = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s;&|<>()'"\\]+))/

// Where the text after a heredoc's body starts, for a body starting at `from`; `from` itself when nothing
// ends it, so the rest of the command is still read.
const heredocEnd = (line: string, from: number, delimiter: string, tabs: boolean) => {
  for (let at = from; at < line.length; ) {
    const newline = line.indexOf('\n', at)
    const end = newline < 0 ? line.length : newline
    const text = line.slice(at, end)
    if ((tabs ? text.replace(/^\t+/, '') : text) === delimiter) return end
    at = end + 1
  }
  return from
}

const shellCommands = (line: string): string[][] => {
  const commands: string[][] = []
  let words: string[] = []
  let word: string | null = null
  let quote: string | null = null
  // Heredocs opened on this line; their bodies follow it, in order.
  let heredocs: { delimiter: string; tabs: boolean }[] = []
  // How deep in `${…}`, where a # is an ordinary character, and in `((…))`, where << is a shift.
  let braces = 0
  let parens = 0
  const endWord = () => {
    if (word !== null) words.push(word)
    word = null
  }
  const endCommand = () => {
    endWord()
    if (words.length > 0) commands.push(words)
    words = []
  }
  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i)
    if (quote !== null) {
      if (ch === quote) quote = null
      // Inside double quotes a backslash keeps a quote, a backslash, a $ or a backtick as itself.
      else if (quote === '"' && ch === '\\' && /["\\$`]/.test(line.charAt(i + 1))) word = (word ?? '') + line.charAt(++i)
      else word = (word ?? '') + ch
    } else if (ch === "'" || ch === '"') {
      quote = ch
      word = word ?? ''
    } else if (ch === '\\' && i + 1 < line.length) {
      word = (word ?? '') + line.charAt(++i)
    } else if (ch === '#' && word === null && braces === 0) {
      const newline = line.indexOf('\n', i)
      i = (newline < 0 ? line.length : newline) - 1
    } else if (line.startsWith('<<<', i)) {
      word = (word ?? '') + '<<<'
      i += 2
    } else if (line.startsWith('<<', i) && parens === 0) {
      const [opening = '<<', dash, single, double, bare] = HEREDOC.exec(line.slice(i, i + 200)) ?? []
      const delimiter = single ?? double ?? bare
      if (delimiter !== undefined) heredocs.push({ delimiter, tabs: dash === '-' })
      endWord()
      i += opening.length - 1
    } else if (ch === '&' && word !== null && /[<>]$/.test(word)) {
      word += ch
    } else if (ch === ';' || ch === '&' || ch === '|' || ch === '\n') {
      if ((ch === '&' || ch === '|') && line.charAt(i + 1) === ch) i++
      endCommand()
      if (ch === '\n') {
        for (const { delimiter, tabs } of heredocs) {
          const end = heredocEnd(line, i + 1, delimiter, tabs)
          if (end > i + 1) i = end
        }
        heredocs = []
      }
    } else if (/\s/.test(ch)) {
      endWord()
    } else {
      if (line.startsWith('${', i)) braces++
      else if (ch === '}' && braces > 0) braces--
      else if (ch === '(' && (parens > 0 || line.charAt(i + 1) === '(')) parens++
      else if (ch === ')' && parens > 0) parens--
      word = (word ?? '') + ch
    }
  }
  endCommand()
  return commands
}

export const codexModel = (command: string) => {
  for (const words of shellCommands(command)) {
    // The program the command runs, past any VAR=value and env in front of it.
    let i = 0
    while (i < words.length && (words[i] === 'env' || /^\w+=/.test(words[i] ?? ''))) i++
    const program = words[i]?.split('/').pop()
    const args = words.slice(i + 1)
    if (program !== 'codex-locked' && !(program === 'codex' && args.includes('exec'))) continue
    const flag = args.findIndex(w => w === '-m' || w === '--model')
    const model = (flag >= 0 ? args[flag + 1] : args.find(w => w.startsWith('--model='))?.slice(8)) || 'codex'
    const effort = args.map(w => /^(?:--config=)?model_reasoning_effort\s*=\s*['"]*([a-z]+)/.exec(w)?.[1]).find(Boolean)
    return modelLabel(model, effort)
  }
  return undefined
}
