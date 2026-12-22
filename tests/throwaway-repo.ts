import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Git, RunResult } from '../hooks/util'

// Real Git repositories in a temporary folder, out of reach of the person's own Git: no config or ignore file of
// theirs is read, and a GIT_DIR from a hook running these tests can't point git at the repository they're in.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'fleet-street-')))
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  HOME: root,
  XDG_CONFIG_HOME: join(root, 'config'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
}
export const removeRepos = () => {
  rmSync(root, { recursive: true, force: true })
}

const run = (folder: string, args: string[]): RunResult => {
  const ran = spawnSync('git', args, { cwd: folder, env, encoding: 'utf8' })
  return { exitCode: ran.status ?? 1, stdout: ran.stdout, stderr: ran.stderr, isStdoutTruncated: false }
}

export type Repo = {
  folder: string
  // Runs git here and fails the test when git does.
  git: (...args: string[]) => string
  // The same git as the banner's modules take it.
  read: Git
  write: (path: string, content: string | Uint8Array) => void
  commit: (message: string) => void
}

let made = 0
// A repository on `main` with one commit, holding `a.txt` with three lines.
export const makeRepo = (folder = join(root, String(++made))): Repo => {
  mkdirSync(folder, { recursive: true })
  const git = (...args: string[]) => {
    const ran = run(folder, args)
    if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`)
    return ran.stdout
  }
  const write = (path: string, content: string | Uint8Array) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), content)
  }
  const commit = (message: string) => {
    git('add', '--all')
    git('commit', '--quiet', '--message', message)
  }
  git('init', '--quiet', '--initial-branch', 'main')
  write('a.txt', 'one\ntwo\nthree\n')
  commit('first')
  return { folder, git, read: (...args) => Promise.resolve(run(folder, args)), write, commit }
}
