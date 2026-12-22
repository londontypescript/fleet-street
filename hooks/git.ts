import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { DiffState, RepoName, Worktree } from '../types'
import { readDiff } from './diff'
import { PR_BRANCHES } from './gh'
import { contextKey, refreshPrs, repoContext, setRepoContext } from './github'
import type { RepoContext } from './github'
import { mainBranchName, workVisible } from './options'
import { realPath } from './sessions'
import { ok } from './util'
import type { Git } from './util'

// The repository's other worktrees (not the one this session is in), in git's order.
const worktrees = atom({ plugin: 'fleet-street', key: 'worktrees' } as const, [] as Worktree[])
// The session folder's branch, `@<hash>` on a detached HEAD, null outside a git repository.
const branch = atom({ plugin: 'fleet-street', key: 'branch' } as const, null as string | null)
// The repository (or folder) the top row names; null until the first local refresh.
const repoName = atom({ plugin: 'fleet-street', key: 'repoName' } as const, null as RepoName | null)
// The branch's diff against the main branch; null outside a git repository or with the work row off.
const diff = atom({ plugin: 'fleet-street', key: 'diff' } as const, null as DiffState | null)

// The app names a subagent's worktree branch worktree-agent-<id>.
const AGENT_BRANCH = /^worktree-agent-([0-9a-f]{7})[0-9a-f]*$/

// origin's URL in each of git's spellings: git@github.com:o/n.git, ssh://git@github.com/o/n, https://github.com/o/n.
const GITHUB_URL = /^(?:git@github\.com:|ssh:\/\/git@github\.com(?::\d+)?\/|https:\/\/(?:[^@/]+@)?github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/
const githubSlug = (url: string) => {
  const m = GITHUB_URL.exec(url.trim())
  return m ? `${m[1]}/${m[2]}` : null
}

let branchShown: string | null | undefined
// undefined until the first publish, which always goes through: the state outlives a hot reload of this module.
let worktreesShown: string | undefined
let treesKnown: Worktree[] = []
let diffShown = ''
let repoNameShown: string | undefined

// The last part of a path, by either separator.
const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

async function publishRepoName($: EngineInterface, next: RepoName) {
  const key = JSON.stringify(next)
  if (key === repoNameShown) return
  repoNameShown = key
  await update($, repoName, () => next)
}

let localRunning = false
let localAgain = false

// Branch, worktrees and diff, read in one pass from the repository's top folder so they always describe
// the same checkout. One pass runs at a time; a call while one runs asks for one more after it.
export async function refreshLocal($: EngineInterface) {
  if (localRunning) {
    localAgain = true
    return
  }
  localRunning = true
  try {
    do {
      localAgain = false
      await scanLocal($)
    } while (localAgain)
  } catch (err) {
    $.ui.log(`fleet-street: git refresh failed: ${err}`)
  } finally {
    localRunning = false
  }
}

async function scanLocal($: EngineInterface) {
  const cwd = await $.session.cwd()
  const top = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd, timeoutMs: 5000 }).catch(() => null)
  if (!ok(top)) {
    await publishRepoName($, { owner: null, name: baseName(cwd), folder: null })
    await publishLocal($, null, [], null, null)
    return
  }
  // Only git's closing newline is cut: like the worktree paths, this one may end in a space.
  const topPath = top.stdout.replace(/\r?\n$/, '')
  const git: Git = (...args) => $.process.run(['git', ...args], { cwd: topPath, timeoutMs: 5000 }).catch(() => null)

  let name: string | null = null
  let onBranch: string | null = null
  const current = await git('branch', '--show-current')
  if (ok(current)) {
    onBranch = current.stdout.trim() || null
    name = onBranch
    if (name === null) {
      const head = await git('rev-parse', '--short', 'HEAD')
      name = ok(head) ? `@${head.stdout.trim()}` : null
    }
  }
  const listed = await listWorktrees($, git, topPath)
  const trees = listed ?? treesKnown
  const origin = await git('remote', 'get-url', 'origin')
  const slug = ok(origin) ? githubSlug(origin.stdout) : null
  // Named by its GitHub repository, with the folder after it when that's named otherwise (a worktree's).
  const folder = baseName(topPath)
  const [owner, repo] = slug ? (slug.split('/') as [string, string]) : [null, folder]
  await publishRepoName($, { owner, name: repo, folder: folder === repo ? null : folder })
  const d = workVisible ? await readDiff(git) : null
  // This session's branch first, then the worktrees' in the order row 2 shows them; detached ones have none.
  const ordered = [onBranch, ...trees.filter(w => !w.agent).map(w => w.branch), ...trees.filter(w => w.agent).map(w => w.branch)]
  const locals = ordered.filter((b): b is string => b !== null)
  const named = workVisible && slug !== null ? await githubNames(git, locals) : locals
  const branches = [...new Set(named)].slice(0, PR_BRANCHES)
  await publishLocal($, name, listed, d, { top: topPath, slug, branches })
}

// Each local branch's name on GitHub, where its PR would be: its upstream's when it was pushed to origin under
// another name, else its own. An upstream can also be just what the branch was cut from, so it's passed over
// when it's the main branch, or when origin has a branch of the local name (the branch was pushed as itself).
// One gone from origin is passed over too. All read from the refs as they stand locally; the local names when
// git can't list them.
async function githubNames(git: Git, locals: string[]): Promise<string[]> {
  const format = ['%(refname)', '%(symref)', '%(upstream)', '%(upstream:remotename)', '%(upstream:remoteref)'].join('%09')
  const listed = await git('for-each-ref', `--format=${format}`, 'refs/heads', 'refs/remotes/origin')
  if (!ok(listed) || listed.isStdoutTruncated) return locals
  // A ref's name can't hold a tab.
  const refs = new Map(
    listed.stdout
      .split(/\r?\n/)
      .map(l => l.split('\t'))
      .map(([ref = '', ...rest]) => [ref, rest] as const),
  )
  const originHead = refs.get('refs/remotes/origin/HEAD')?.[0]
  return locals.map(name => {
    const [, upstream = '', remote, remoteRef = ''] = refs.get(`refs/heads/${name}`) ?? []
    if (remote !== 'origin' || !remoteRef.startsWith('refs/heads/') || !refs.has(upstream)) return name
    const pushedAs = remoteRef.slice('refs/heads/'.length)
    // `main` counts even when the option names another branch and origin/HEAD isn't set.
    if (pushedAs === mainBranchName || pushedAs === 'main' || upstream === originHead) return name
    // A custom fetch mapping keeps origin's branches elsewhere, where the next check would miss them.
    if (upstream !== `refs/remotes/origin/${pushedAs}` || refs.has(`refs/remotes/origin/${name}`)) return name
    return pushedAs
  })
}

// A failed listing (null) keeps the worktrees last shown, so a hiccup neither blanks row 2 nor sets off a PR refresh.
async function publishLocal($: EngineInterface, name: string | null, trees: Worktree[] | null, d: DiffState | null, ctx: RepoContext | null) {
  if (name !== branchShown) {
    branchShown = name
    await update($, branch, () => name)
  }
  if (trees !== null) {
    treesKnown = trees
    const key = trees.map(w => `${w.path}|${w.name}`).join()
    if (key !== worktreesShown) {
      worktreesShown = key
      await update($, worktrees, () => trees)
    }
  }
  const dk = JSON.stringify(d)
  if (dk !== diffShown) {
    diffShown = dk
    await update($, diff, () => d)
  }
  const changed = contextKey(ctx) !== contextKey(repoContext)
  setRepoContext(ctx)
  if (changed) void refreshPrs($)
}

// `git worktree list --porcelain`: one block per worktree, `worktree <path>` then `branch refs/heads/<name>`
// or `detached` (named by its folder). The session's own worktree and stale (prunable) ones are left out.
// null when git can't list them.
async function listWorktrees($: EngineInterface, git: Git, topPath: string): Promise<Worktree[] | null> {
  const listed = await git('worktree', 'list', '--porcelain')
  if (!ok(listed)) return null
  const found: Worktree[] = []
  const here = await realPath($, topPath)
  // Lines are split but not trimmed: a path may end in a space.
  for (const block of listed.stdout.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/)
    const path = lines.find(l => l.startsWith('worktree '))?.slice(9)
    if (!path || lines.some(l => l === 'bare' || l.startsWith('prunable'))) continue
    // Only two paths that both resolve can be the same; failing that, the paths as git gives them.
    const real = await realPath($, path)
    if (here !== null && real !== null ? real === here : path === topPath) continue
    const ref = lines.find(l => l.startsWith('branch '))?.slice(7)
    // A detached worktree has no branch to go by, so its folder names it (a throwaway checkout's
    // folder says what it is for); the commit only when the folder can't be named.
    const head = lines.find(l => l.startsWith('HEAD '))?.slice(5, 12)
    const folder = path.split(/[\\/]/).filter(Boolean).pop()
    const onBranch = ref ? ref.replace(/^refs\/heads\//, '') : null
    const name = onBranch ?? folder ?? (head ? `@${head}` : path)
    found.push({ path, name, branch: onBranch, agent: /\/\.claude\/worktrees\/agent-[^/]+$/.test(path) || AGENT_BRANCH.test(name) })
  }
  return found
}
