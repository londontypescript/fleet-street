import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { CiRun, Pr, PrState } from '../types'
import { summariseChecks } from './checks'
import { PR_FAST_MS, PR_SLOW_MS, REQUIRED_MS, REQUIRED_SOURCES, fetchBranch, fetchRuns, ghJson } from './gh'
import type { PrFail, SharedPr } from './gh'
import { pickMilestone } from './milestone'
import { milestoneName, workVisible } from './options'
import { FETCHES, REQUIRED_KEEP_MS, SHARED_STALE_MS, backoffFile, fetchShared, fileName, isDue, logCache, readShared, repoFolder } from './shared'
import type { Shared } from './shared'

// The open PRs from this session's branch and the worktrees' branches; null when the repository isn't on GitHub.
const prs = atom({ plugin: 'fleet-street', key: 'prs' } as const, null as PrState | null)

// The repository the session is in, as the last local refresh found it: its top folder, its GitHub
// repository (owner/name; null when origin isn't on github.com) and the branches whose PRs the row
// shows, by their names on GitHub.
export type RepoContext = { top: string; slug: string | null; branches: string[] }
export let repoContext: RepoContext | null = null
export const contextKey = (c: RepoContext | null) => (c ? [c.top, c.slug, ...c.branches].join('\0') : '')
export const setRepoContext = (c: RepoContext | null) => {
  repoContext = c
}

let prsRunning = false
let prsAgain = false
// The fetches this session has running, by file, and when it last set out for each: never again within
// PR_FAST_MS, so a file that can't be written (and so always looks due) can't set off a run of fetches.
const fetching = new Set<string>()
const fetchedAt = new Map<string, number>()
let prsShown = ''
let prsLogged = ''

export async function refreshPrs($: EngineInterface) {
  if (prsRunning) {
    prsAgain = true
    return
  }
  prsRunning = true
  try {
    do {
      prsAgain = false
      await syncPrs($)
    } while (prsAgain)
  } catch (err) {
    $.ui.log(`fleet-street: PR refresh failed: ${err}`)
  } finally {
    prsRunning = false
  }
}

async function setPrs($: EngineInterface, next: PrState | null) {
  const key = JSON.stringify(next)
  if (key !== prsShown) {
    prsShown = key
    await update($, prs, () => next)
  }
}

// Reads the shared files this session needs, draws from them, and sets out to fetch the ones that are due.
// Called every few seconds, at a turn's end and when the branches change; it never waits for GitHub: a
// fetch, once its answer is written, calls this again.
async function syncPrs($: EngineInterface) {
  const ctx = repoContext
  if (!workVisible || ctx === null || ctx.slug === null) {
    await setPrs($, null)
    return
  }
  const slug = ctx.slug
  const key = contextKey(ctx)
  const folder = await repoFolder($, slug)
  const t = Date.now()

  const branchFiles = ctx.branches.map(b => ({ branch: b, path: `${folder}/${fileName('pr', b)}` }))
  const milestonesPath = `${folder}/milestones.json`
  const runsPath = `${folder}/runs.json`
  const branchAnswers = await Promise.all(branchFiles.map(f => readShared<SharedPr[]>($, f.path)))
  const milestones = await readShared<Record<string, unknown>[]>($, milestonesPath)
  const runsAnswer = await readShared<CiRun[]>($, runsPath)
  const found = branchAnswers.flatMap((s, i) => (s?.data ?? []).filter(p => p.branch === branchFiles[i]?.branch))
  const bases = [...new Set(found.map(p => p.base).filter(Boolean))]
  const requiredFiles = bases.flatMap(b => REQUIRED_SOURCES.map(s => ({ base: b, source: s, path: `${folder}/${fileName(`required-${s.id}`, b)}` })))
  const requiredAnswers = await Promise.all(requiredFiles.map(f => readShared<string[]>($, f.path)))
  if (contextKey(repoContext) !== key) return

  // Draw. The PRs go by what each branch's file last held; the row is stale while any of them has failed since
  // or is too old, and unavailable when none has an answer and one says GitHub can't give one.
  const requiredFor = (base: string) => [
    ...new Set(
      requiredFiles.flatMap((f, i) => {
        const s = requiredAnswers[i]
        return f.base === base && s?.data && t - s.at < REQUIRED_KEEP_MS ? s.data : []
      }),
    ),
  ]
  const prsFound: Pr[] = found.map(({ base, rollup, ...p }) => ({ ...p, checks: summariseChecks(rollup, requiredFor(base)) }))
  const answered = branchAnswers.filter((s): s is Shared<SharedPr[]> => s !== null && s.at > 0)
  const failure = branchAnswers.find(s => s?.failure && s.failedAt > s.at)?.failure ?? null
  const runList = runsAnswer?.data ?? []
  const shownMilestone = Array.isArray(milestones?.data) ? pickMilestone(milestones.data, milestoneName) : null
  if (answered.length === 0 && failure) {
    if (failure.reason !== prsLogged) {
      prsLogged = failure.reason
      $.ui.log(`fleet-street: PRs unavailable: ${failure.reason}`)
    }
    await setPrs($, { kind: 'unavailable', reason: failure.reason })
  } else if (answered.length === 0 && branchFiles.length > 0) {
    await setPrs($, { kind: 'loading' })
  } else {
    prsLogged = ''
    // The milestone and the runs count too: an answer of theirs that has failed since or is too old dims the rows.
    const old = (s: Shared<unknown> | null) => s !== null && s.at > 0 && (s.failedAt > s.at || t - s.at >= SHARED_STALE_MS)
    const stale = failure !== null || answered.some(s => t - s.at >= SHARED_STALE_MS) || old(milestones) || old(runsAnswer)
    await setPrs($, { kind: 'ok', prs: prsFound, runs: runList, milestone: shownMilestone, stale })
  }

  // Fetch what's due, unless a rate-limit reply holds every fetch off.
  const backoff = await $.fs
    .read(await backoffFile($))
    .then(text => Number((JSON.parse(text) as { until?: unknown }).until) || 0)
    .catch(() => 0)
  if (t < backoff) return
  const gh = (...args: string[]) =>
    $.process.run(['gh', ...args], { cwd: ctx.top, timeoutMs: 15_000, env: { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } }).then(
      run => ({ run }),
      err => ({ error: String(err) }),
    )
  const pace = (running: boolean) => (running ? PR_FAST_MS : PR_SLOW_MS)
  const due: { path: string; run: () => Promise<void> }[] = []
  branchFiles.forEach((f, i) => {
    const s = branchAnswers[i] ?? null
    const running = (s?.data ?? []).some(p => summariseChecks(p.rollup)?.running)
    if (isDue(s, pace(running), t)) due.push({ path: f.path, run: () => fetchShared($, f.path, fetchBranch(slug, gh, f.branch)) })
  })
  if (isDue(milestones, PR_SLOW_MS, t)) {
    due.push({
      path: milestonesPath,
      run: () =>
        fetchShared($, milestonesPath, async () => {
          const got = ghJson(slug, await gh('api', `repos/${slug}/milestones?state=open&per_page=100`))
          return 'data' in got && !Array.isArray(got.data)
            ? { failure: { kind: 'stale', reason: 'gh gave an unreadable reply' } }
            : (got as { data: Record<string, unknown>[] } | { failure: PrFail })
        }),
    })
  }
  if (isDue(runsAnswer, pace(runList.some(r => r.doneAt === undefined)), t)) {
    due.push({ path: runsPath, run: () => fetchShared($, runsPath, fetchRuns(slug, gh)) })
  }
  requiredFiles.forEach((f, i) => {
    if (!isDue(requiredAnswers[i] ?? null, REQUIRED_MS, t)) return
    due.push({
      path: f.path,
      run: () =>
        fetchShared($, f.path, async () => {
          const got = ghJson(slug, await gh('api', f.source.path(slug, f.base)))
          return 'data' in got ? { data: f.source.names(got.data) } : got
        }),
    })
  })
  for (const d of due) {
    if (fetching.size >= FETCHES) break
    if (fetching.has(d.path) || t - (fetchedAt.get(d.path) ?? 0) < PR_FAST_MS) continue
    fetching.add(d.path)
    fetchedAt.set(d.path, t)
    void d
      .run()
      .catch(err => logCache($, `fetch failed: ${err}`))
      .finally(() => {
        fetching.delete(d.path)
        void refreshPrs($)
      })
  }
}
