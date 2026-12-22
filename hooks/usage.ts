import { fmtDuration } from './format'

// Subscriptions (which report rate limits) get the 1-hour prompt cache; API keys the 5-minute one.
export const TTL_SUBSCRIPTION_MS = 60 * 60 * 1000
export const TTL_API_MS = 5 * 60 * 1000

export const levelColor = (pct: number) => (pct >= 90 ? 'red' : pct >= 70 ? 'yellow' : 'green')
// The context is coloured by the worse of its percentage and its size: on a large window a session is worth
// handing over long before the percentage looks high.
export const contextColor = (pct: number, tokens: number, warn: number, handover: number) =>
  levelColor(pct) === 'red' || tokens >= handover ? 'red' : levelColor(pct) === 'yellow' || tokens >= warn ? 'yellow' : 'green'

// Both halves use the same full block so they line up; the empty part is just drawn grey.
export const BAR_WIDTH = 6
export const filledCells = (pct: number) => Math.min(BAR_WIDTH, Math.round((pct / 100) * BAR_WIDTH))

export const LABELS: Record<string, string> = { five_hour: '5h', seven_day: 'week', spend_limit: 'spend' }

export const FINAL_COUNTDOWN_MS = 5 * 60 * 1000

// m:ss in the final five minutes, whole minutes before that.
export const fmtCacheLeft = (ms: number) => (ms <= FINAL_COUNTDOWN_MS ? fmtDuration(ms) : `${Math.min(60, Math.ceil(ms / 60_000))}m`)
