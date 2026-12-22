import type { CiRun, Pr } from '../types'
import { RUN_FIELDS, RUN_LIST, jobChecks, pickRuns, withRunResult } from './checks'
import { text } from './util'
import type { RunResult } from './util'

export type PrFail = { kind: 'unavailable' | 'stale' | 'rate'; reason: string }
// A PR as shared: its checks are summarised by each session against the required checks it reads.
export type SharedPr = Omit<Pr, 'checks'> & { base: string; rollup: unknown }

// PRs are looked up for at most this many branches: this session's, then the worktrees'.
export const PR_BRANCHES = 10
const PR_FIELDS = 'number,title,url,headRefName,baseRefName,isDraft,isCrossRepository,mergeable,statusCheckRollup'
// The checks a base branch requires (its rulesets' and its classic protection's) are fetched again this often.
export const REQUIRED_MS = 5 * 60_000
// A resource is fetched again this often while any of its checks or runs are going, else this often; a
// rate-limit reply holds off every fetch for the third.
export const PR_FAST_MS = 15_000
export const PR_SLOW_MS = 60_000
export const PR_BACKOFF_MS = 5 * 60_000

// The check names a ruleset (`rules/branches/<base>`) requires.
const rulesetNames = (rules: unknown) => {
  const names: string[] = []
  if (Array.isArray(rules)) {
    for (const r of rules as Record<string, unknown>[]) {
      const checks = r.type === 'required_status_checks' ? (r.parameters as Record<string, unknown> | null)?.required_status_checks : null
      if (Array.isArray(checks)) for (const c of checks as Record<string, unknown>[]) names.push(text(c.context))
    }
  }
  return names.filter(Boolean)
}
// The check names classic branch protection (`branches/<base>`) requires.
const classicNames = (branchInfo: unknown) => {
  const classic = ((branchInfo as Record<string, unknown> | null)?.protection as Record<string, unknown> | undefined)?.required_status_checks as
    | Record<string, unknown>
    | undefined
  const names: string[] = []
  if (Array.isArray(classic?.contexts)) names.push(...(classic.contexts as unknown[]).map(String))
  if (Array.isArray(classic?.checks)) names.push(...(classic.checks as Record<string, unknown>[]).map(c => text(c.context)))
  return names.filter(Boolean)
}
export const REQUIRED_SOURCES = [
  { id: 'rules', path: (slug: string, b: string) => `repos/${slug}/rules/branches/${encodeURIComponent(b)}`, names: rulesetNames },
  { id: 'classic', path: (slug: string, b: string) => `repos/${slug}/branches/${encodeURIComponent(b)}`, names: classicNames },
]

const classifyGh = (slug: string, ran: { run: RunResult } | { error: string }): PrFail | null => {
  if ('error' in ran) {
    return /tim(e|ed) ?out/i.test(ran.error) ? { kind: 'stale', reason: 'gh timed out' } : { kind: 'unavailable', reason: 'gh could not run' }
  }
  if (ran.run.exitCode === 0) return null
  const err = ran.run.stderr
  if (/rate limit/i.test(err)) return { kind: 'rate', reason: 'GitHub rate limit' }
  if (/auth login|not logged in|authenticat|HTTP 401|GH_TOKEN/i.test(err)) return { kind: 'unavailable', reason: 'gh not signed in' }
  if (/Could not resolve to a Repository|HTTP 403|HTTP 404/i.test(err)) return { kind: 'unavailable', reason: `no access to ${slug}` }
  return { kind: 'stale', reason: err.trim().split(/\r?\n/)[0]?.slice(0, 80) || `gh exited ${ran.run.exitCode}` }
}

type GhRan = { run: RunResult } | { error: string }
// A gh answer as JSON, or why there's none.
export const ghJson = (slug: string, ran: GhRan): { data: unknown } | { failure: PrFail } => {
  const f = classifyGh(slug, ran)
  if (f) return { failure: f }
  try {
    return { data: JSON.parse((ran as { run: RunResult }).run.stdout) }
  } catch {
    return { failure: { kind: 'stale', reason: 'gh gave an unreadable reply' } }
  }
}

// One `gh pr list --head` per branch, so a repository with hundreds of open PRs can't push these off the first
// page. PRs from forks are dropped: a fork's branch may share a name with one here.
export const fetchBranch = (slug: string, gh: (...a: string[]) => Promise<GhRan>, b: string) => async () => {
  const got = ghJson(slug, await gh('pr', 'list', '-R', slug, '--head', b, '--state', 'open', '--limit', '20', '--json', PR_FIELDS))
  if (!('data' in got)) return got
  if (!Array.isArray(got.data)) return { failure: { kind: 'stale', reason: 'gh gave an unreadable reply' } as PrFail }
  const prs: SharedPr[] = []
  for (const p of got.data as Record<string, unknown>[]) {
    if (p.isCrossRepository || p.headRefName !== b || prs.some(x => x.number === p.number)) continue
    prs.push({
      number: Number(p.number),
      title: text(p.title).replace(/\s+/g, ' ').trim(),
      url: text(p.url),
      branch: b,
      draft: Boolean(p.isDraft),
      conflict: p.mergeable === 'CONFLICTING',
      base: text(p.baseRefName),
      rollup: p.statusCheckRollup,
    })
  }
  return { data: prs }
}

// The latest runs a push, a dispatch, a release or a schedule started, each with its jobs. A run whose jobs
// can't be read keeps the jobs last read for it.
export const fetchRuns = (slug: string, gh: (...a: string[]) => Promise<GhRan>) => async (before: CiRun[] | null) => {
  const got = ghJson(slug, await gh('run', 'list', '-R', slug, '--limit', RUN_LIST, '--json', RUN_FIELDS))
  if (!('data' in got)) return got
  if (!Array.isArray(got.data)) return { failure: { kind: 'stale', reason: 'gh gave an unreadable reply' } as PrFail }
  const picked = pickRuns(got.data as Record<string, unknown>[], Date.now())
  const jobs = await Promise.all(picked.map(r => gh('run', 'view', String(r.databaseId), '-R', slug, '--json', 'jobs')))
  // A rate limit on any of them holds every fetch off, as one on the list does.
  const limited = jobs.map(j => classifyGh(slug, j)).find(f => f?.kind === 'rate')
  if (limited) return { failure: limited }
  const runs: CiRun[] = picked.map((r, i) => {
    const id = Number(r.databaseId)
    const answer = ghJson(slug, jobs[i] as GhRan)
    return {
      id,
      workflow: text(r.workflowName),
      url: text(r.url),
      checks: withRunResult(
        'data' in answer ? jobChecks((answer.data as { jobs?: unknown } | null)?.jobs) : (before?.find(x => x.id === id)?.checks ?? null),
        text(r.status),
        text(r.conclusion),
      ),
      ...(r.status === 'completed' ? { doneAt: Date.parse(String(r.updatedAt)) } : {}),
    }
  })
  return { data: runs }
}
