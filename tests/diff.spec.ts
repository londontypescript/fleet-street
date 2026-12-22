import { chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { readDiff } from '../hooks/diff'
import { setMainBranchName } from '../hooks/options'
import { makeRepo, removeRepos } from './throwaway-repo'

afterAll(removeRepos)
afterEach(() => {
  setMainBranchName('main')
})

const changed = (files: number, added: number, deleted: number) => ({ kind: 'ok', files, added, deleted, clean: false })
const CLEAN = { kind: 'ok', files: 0, added: 0, deleted: 0, clean: true }
const BINARY = new Uint8Array([0, 1, 10, 0])

describe("the branch's diff", () => {
  it('is clean on an untouched main', async () => {
    expect(await readDiff(makeRepo().read)).toEqual(CLEAN)
  })

  it('counts what the branch committed and what is not committed yet, new files included', async () => {
    const repo = makeRepo()
    repo.git('switch', '--quiet', '--create', 'topic')
    repo.write('b.txt', '1\n2\n')
    repo.commit('add b')
    repo.write('a.txt', 'one\nthree\n')
    repo.write('new.txt', '1\n2\n3\n')
    expect(await readDiff(repo.read)).toEqual(changed(3, 5, 1))
  })

  it('starts where the branch left main, not at what main has become', async () => {
    const repo = makeRepo()
    repo.git('switch', '--quiet', '--create', 'topic')
    repo.write('b.txt', '1\n')
    repo.commit('add b')
    repo.git('switch', '--quiet', 'main')
    repo.write('c.txt', '1\n2\n3\n4\n')
    repo.commit('add c')
    repo.git('switch', '--quiet', 'topic')
    expect(await readDiff(repo.read)).toEqual(changed(1, 1, 0))
  })

  it("compares with origin's main when there is one, else the local one", async () => {
    const repo = makeRepo()
    repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    repo.write('b.txt', '1\n')
    repo.commit('add b on main, not pushed')
    expect(await readDiff(repo.read)).toEqual(changed(1, 1, 0))
    repo.git('update-ref', '-d', 'refs/remotes/origin/main')
    expect(await readDiff(repo.read)).toEqual(CLEAN)
  })

  it('follows the main branch the option names, and is unavailable without it', async () => {
    const repo = makeRepo()
    setMainBranchName('trunk')
    expect(await readDiff(repo.read)).toEqual({ kind: 'unavailable' })
    repo.git('branch', 'trunk')
    expect(await readDiff(repo.read)).toEqual(CLEAN)
  })

  it('counts a renamed file once', async () => {
    const repo = makeRepo()
    repo.git('mv', 'a.txt', 'renamed.txt')
    repo.write('b.txt', '1\n')
    expect(await readDiff(repo.read)).toEqual(changed(2, 1, 0))
  })

  it('leaves ignored files out', async () => {
    const repo = makeRepo()
    repo.write('.gitignore', '*.log\n')
    repo.commit('ignore logs')
    repo.write('out.log', '1\n')
    expect(await readDiff(repo.read)).toEqual(CLEAN)
  })

  it('counts every new file, but the lines of the first 200 only', async () => {
    const repo = makeRepo()
    for (let i = 0; i < 205; i++) repo.write(`new/${i}.txt`, 'line\n')
    expect(await readDiff(repo.read)).toEqual(changed(205, 200, 0))
  })

  it('is unavailable when git gave only part of its answer', async () => {
    const repo = makeRepo()
    const cut = async (...args: string[]) => {
      const ran = await repo.read(...args)
      return ran && { ...ran, isStdoutTruncated: args[0] === 'ls-files' }
    }
    expect(await readDiff(cut)).toEqual({ kind: 'unavailable' })
  })
})

describe('a repository nested in this one', () => {
  it('is no change when it is a worktree', async () => {
    const repo = makeRepo()
    repo.git('worktree', 'add', '--quiet', '-b', 'agent', '.claude/worktrees/agent-1')
    expect(await readDiff(repo.read)).toEqual(CLEAN)
  })

  it('is no change when it is a repository of its own', async () => {
    const repo = makeRepo()
    makeRepo(join(repo.folder, 'vendor/lib'))
    expect(await readDiff(repo.read)).toEqual(CLEAN)
  })

  it("doesn't hide a new file beside it", async () => {
    const repo = makeRepo()
    repo.git('worktree', 'add', '--quiet', '-b', 'agent', '.claude/worktrees/agent-1')
    repo.write('new.txt', '1\n2\n3\n')
    expect(await readDiff(repo.read)).toEqual(changed(1, 3, 0))
  })
})

describe('a change without lines is still a changed file', () => {
  it('for a binary, new or committed', async () => {
    const repo = makeRepo()
    repo.write('new.bin', BINARY)
    expect(await readDiff(repo.read)).toEqual(changed(1, 0, 0))
    repo.git('switch', '--quiet', '--create', 'topic')
    repo.commit('add a binary')
    expect(await readDiff(repo.read)).toEqual(changed(1, 0, 0))
  })

  it('for an empty file', async () => {
    const repo = makeRepo()
    repo.write('empty', '')
    expect(await readDiff(repo.read)).toEqual(changed(1, 0, 0))
  })

  it('for a change of permissions', async () => {
    const repo = makeRepo()
    repo.git('config', 'core.fileMode', 'true')
    chmodSync(join(repo.folder, 'a.txt'), 0o755)
    expect(await readDiff(repo.read)).toEqual(changed(1, 0, 0))
  })

  it('and a deleted file counts its lines as deleted', async () => {
    const repo = makeRepo()
    rmSync(join(repo.folder, 'a.txt'))
    expect(await readDiff(repo.read)).toEqual(changed(1, 0, 3))
  })
})
