import type { Checks } from '../types'

// A check run's conclusion, or a legacy status context's state, that counts as failed or passed.
const CHECK_FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE', 'ERROR'])
const CHECK_PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])

// statusCheckRollup mixes check runs (`status`, then `conclusion` once COMPLETED) with legacy status
// contexts (`state`), and keeps every run: a re-run's superseded (often cancelled) run stays beside it. As on
// GitHub's own page, only the latest run of each check counts: by workflow and name, or a status's context.
// A failure wins over running checks; a value not known here makes the result unknown.
const latestChecks = (rollup: Record<string, unknown>[]) => {
  // ISO times compare as strings. A run not started yet (no time, or GitHub's zero time 0001-01-01) is a
  // queued re-run, so it counts as the latest; between two such, the later in the rollup's order. One that
  // finished without starting (cancelled while queued) goes by when it finished, so its re-run still wins.
  const timeOf = (value: unknown) => {
    const at = String(value ?? '')
    return at === '' || at.startsWith('0001-') ? null : at
  }
  const startOf = (c: Record<string, unknown>) =>
    timeOf(c.startedAt) ?? (c.status === 'COMPLETED' ? (timeOf(c.completedAt) ?? '') : '\uffff')
  const latest = new Map<string, Record<string, unknown>>()
  for (const c of rollup) {
    const key = `${String(c.workflowName ?? '')}\0${String(c.name ?? c.context ?? '')}`
    const kept = latest.get(key)
    if (!kept || startOf(c) >= startOf(kept)) latest.set(key, c)
  }
  return [...latest.values()]
}

// required: the check names the PR's base branch requires; those not reported yet count as missing, in the
// total but not passed. A PR in conflict never gets them: the workflows a pull_request event starts don't run.
export const summariseChecks = (raw: unknown, required: string[] = []): Checks | null => {
  const rollup = latestChecks(Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [])
  const reported = new Set(rollup.map(c => String(c.name ?? c.context ?? '')))
  const missing = required.filter(r => !reported.has(r)).length
  if (rollup.length === 0 && missing === 0) return null
  let passed = 0
  let failed = 0
  let running = 0
  let unknown = 0
  const failedNames: string[] = []
  for (const c of rollup) {
    const legacy = c.__typename === 'StatusContext' || (c.status === undefined && typeof c.state === 'string')
    const done = legacy ? c.state !== 'PENDING' && c.state !== 'EXPECTED' : c.status === 'COMPLETED'
    const result = String((legacy ? c.state : c.conclusion) ?? '')
    if (!done && (legacy || typeof c.status === 'string')) running++
    else if (CHECK_PASSED.has(result)) passed++
    else if (CHECK_FAILED.has(result)) {
      failed++
      failedNames.push(String(c.name ?? c.context ?? '').replace(/\s+/g, ' ').trim() || '?')
    } else unknown++
  }
  const state = failed > 0 ? 'fail' : running > 0 ? 'running' : missing > 0 ? 'waiting' : unknown > 0 ? 'unknown' : 'pass'
  return { passed, total: rollup.length + missing, state, running: running > 0, failed: failedNames, ...(missing > 0 ? { missing } : {}) }
}

// A run's jobs as `gh run view --json jobs` gives them (lower case), in the rollup's shape (upper case).
export const jobChecks = (raw: unknown): Checks | null =>
  Array.isArray(raw)
    ? summariseChecks(
        (raw as Record<string, unknown>[]).map(j => ({
          name: j.name,
          status: String(j.status ?? '').toUpperCase(),
          conclusion: String(j.conclusion ?? '').toUpperCase(),
          startedAt: j.startedAt,
          completedAt: j.completedAt,
        })),
      )
    : null

// The runs on the ci row: those a push, a dispatch, a release or a schedule started (a PR's are on its own
// row; CodeQL's and issue triggers' are noise). Only each workflow's latest, while running and for a while
// after it finishes, at most this many.
const CI_EVENTS = new Set(['push', 'workflow_dispatch', 'release', 'schedule', 'merge_group', 'repository_dispatch'])
const CI_RUNS = 3
export const CI_DONE_MS = 10 * 60_000
export const RUN_FIELDS = 'databaseId,workflowDatabaseId,workflowName,event,status,conclusion,url,updatedAt'
// Runs listed per refresh: enough that a burst of PR runs doesn't push a running release check off the list.
export const RUN_LIST = '100'

export const pickRuns = (list: Record<string, unknown>[], t: number) => {
  const picked: Record<string, unknown>[] = []
  const seen = new Set<string>()
  // gh lists the newest first. Workflows go by id: two files may share a name. A skipped latest run still
  // counts as the latest, so an older result doesn't show in its place.
  for (const r of list) {
    const workflow = String(r.workflowDatabaseId ?? r.workflowName ?? '')
    if (!CI_EVENTS.has(String(r.event)) || seen.has(workflow)) continue
    seen.add(workflow)
    if (r.conclusion === 'skipped') continue
    if (r.status === 'completed' && t - Date.parse(String(r.updatedAt)) >= CI_DONE_MS) continue
    picked.push(r)
  }
  return picked.slice(0, CI_RUNS)
}

// A run's own result outranks its jobs': one that failed to start has no jobs, and a cancelled one may have
// only passed jobs.
export const withRunResult = (checks: Checks | null, status: string, conclusion: string): Checks | null => {
  const failed = status === 'completed' && CHECK_FAILED.has(conclusion.toUpperCase())
  if (!failed) return checks
  return { passed: 0, total: 0, running: false, failed: [], ...checks, state: 'fail' }
}
