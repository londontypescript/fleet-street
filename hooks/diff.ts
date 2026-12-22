import type { DiffState } from '../types'
import { mainBranchName } from './options'
import { ok } from './util'
import type { Git } from './util'

// New files' lines are counted for at most this many of them.
const UNTRACKED_COUNTED = 200

// Lines added and deleted since the branch left the main branch, and the files they're in (a rename counts
// once), uncommitted work included: the working tree
// against the merge-base of HEAD and origin/<main> (the local <main> when there's no such remote branch), as
// the refs stand locally (nothing is fetched). New files count as added lines; binaries as no lines.
export async function readDiff(git: Git): Promise<DiffState> {
  const remote = `refs/remotes/origin/${mainBranchName}`
  const local = `refs/heads/${mainBranchName}`
  const base = ok(await git('rev-parse', '--verify', '--quiet', `${remote}^{commit}`))
    ? remote
    : ok(await git('rev-parse', '--verify', '--quiet', `${local}^{commit}`))
      ? local
      : null
  if (base === null) return { kind: 'unavailable' }
  const mb = await git('merge-base', 'HEAD', base)
  if (!ok(mb)) return { kind: 'unavailable' }
  const numstat = await git('diff', '--numstat', '-z', mb.stdout.trim())
  if (!ok(numstat) || numstat.isStdoutTruncated) return { kind: 'unavailable' }
  let added = 0
  let deleted = 0
  let files = 0
  // `<added>\t<deleted>\t<path>\0` per file, `-` for a binary's counts; a rename leaves the path empty and
  // follows with its old and new paths as tokens of their own.
  const tokens = numstat.stdout.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(tokens[i] ?? '')
    if (!m) continue
    files++
    if (m[1] !== '-') added += Number(m[1])
    if (m[2] !== '-') deleted += Number(m[2])
    if (m[3] === '') i += 2
  }
  const others = await git('ls-files', '--others', '--exclude-standard', '-z')
  if (!ok(others) || others.isStdoutTruncated) return { kind: 'unavailable' }
  // An entry ending in `/` is a worktree or repository nested in this one, not a changed file.
  const untracked = others.stdout.split('\0').filter(path => path !== '' && !path.endsWith('/'))
  if (untracked.length > 0) {
    // `<path>\0<lines>` per text file with any lines; binaries (-I) and empty files are left out, and git
    // exits 1 when that leaves nothing.
    const counted = await git(
      '--literal-pathspecs',
      'grep',
      '--untracked',
      '--no-color',
      '-I',
      '-c',
      '-z',
      '',
      '--',
      ...untracked.slice(0, UNTRACKED_COUNTED),
    )
    if (counted === null || counted.exitCode > 1 || counted.isStdoutTruncated) return { kind: 'unavailable' }
    if (counted.exitCode === 0) {
      for (const line of counted.stdout.split('\n')) {
        const n = Number(line.split('\0')[1])
        if (Number.isFinite(n)) added += n
      }
    }
  }
  return { kind: 'ok', added, deleted, files: files + untracked.length, clean: files === 0 && untracked.length === 0 }
}
