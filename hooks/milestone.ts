import type { Milestone } from '../types'
import { text } from './util'

// A version-like title (0.2.0, v1.4) as numbers to compare by; null when it isn't one.
const versionOf = (title: string) => {
  const m = /^v?(\d+(?:\.\d+)*)/i.exec(title.trim())
  return m?.[1] ? m[1].split('.').map(Number) : null
}
const compareVersions = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}
// The milestone being worked on: the one the `milestone` option names, else the open one with the lowest
// version, else the open one made first. Null when the repository has none open.
export const pickMilestone = (list: Record<string, unknown>[], named: string): Milestone | null => {
  const chosen =
    list.find(m => named !== '' && m.title === named) ??
    list
      .filter(m => versionOf(String(m.title)) !== null)
      .sort((a, b) => compareVersions(versionOf(String(a.title)) ?? [], versionOf(String(b.title)) ?? []))[0] ??
    [...list].sort((a, b) => Number(a.number) - Number(b.number))[0]
  if (!chosen) return null
  const closed = Number(chosen.closed_issues ?? 0)
  return {
    title: String(chosen.title),
    url: text(chosen.html_url),
    closed,
    total: closed + Number(chosen.open_issues ?? 0),
    headline: headlineOf(text(chosen.description)),
  }
}

// A milestone's description cut to its headline: the words before its first colon (`Agent rules and the merge
// loop: our AGENTS.md uses…`), else its first sentence. A footer after a `---` line is dropped first. It shows
// as a title, so punctuation left at its end (`Small fixes.`, `Setup -`) is dropped too, unless that leaves nothing.
const headlineOf = (description: string) => {
  const body = description.split(/^\s*-{3,}\s*$/m)[0] ?? ''
  const text = body.replace(/\s+/g, ' ').trim()
  // A colon past the first sentence isn't the headline's.
  const colon = /^(.+?):\s/.exec(text)?.[1]?.match(/^(?!.*[.!?]\s).*$/)?.[0]
  const headline = colon ?? /^(.+?[.!?])(\s|$)/.exec(text)?.[1] ?? text
  return headline.replace(/[\s.,:;!?…\-–—]+$/u, '').trim() || headline.trim()
}
