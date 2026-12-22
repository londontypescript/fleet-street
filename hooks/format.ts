export const fmtTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`)

export const fmtDuration = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d${h}h`
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

// Time until a limit resets, to the minute and rounded up: 33m, 3h46m, 6d16h. Never seconds, as the
// banner redraws these once a minute.
export const fmtReset = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 60_000))
  const d = Math.floor(total / 1440)
  const h = Math.floor((total % 1440) / 60)
  const m = total % 60
  if (d > 0) return `${d}d${h}h`
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`
  return `${m}m`
}

// Whole minutes, as 47m or 2h05m.
export const fmtElapsed = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(m / 60)
  return h > 0 ? `${h}h${String(m % 60).padStart(2, '0')}m` : `${m}m`
}

// Row 3's date, in the machine's own time zone: `Sat 25 Oct`.
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 4m, 3h, 2d: at most three characters, so the row's title budget stays predictable.
export const fmtAgo = (ms: number) => {
  const m = Math.floor(Math.max(0, ms) / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h}h` : `${Math.min(99, Math.floor(h / 24))}d`
}

// East Asian wide characters and emoji take two terminal cells; everything else one. The symbol blocks
// (misc symbols, dingbats) are counted wide whole: some are narrow, but counting wide only cuts a title sooner.
const WIDE =
  /[\u1100-\u115f\u231a\u231b\u23e9-\u23f3\u2600-\u27bf\u2b50\u2b55\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f000}-\u{1faff}\u{20000}-\u{3fffd}]/u
const cellsOf = (ch: string) => (WIDE.test(ch) ? 2 : 1)
export const cells = (text: string) => Array.from(text).reduce((w, ch) => w + cellsOf(ch), 0)

// Cut to at most max cells, by characters rather than UTF-16 units, so an emoji is never split in half.
export const truncate = (text: string, max: number) => {
  if (max <= 0) return ''
  if (cells(text) <= max) return text
  let out = ''
  let used = 0
  for (const ch of text) {
    if (used + cellsOf(ch) > max - 1) break
    out += ch
    used += cellsOf(ch)
  }
  return `${out.trimEnd()}…`
}
