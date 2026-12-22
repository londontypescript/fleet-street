import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'

import { makeRepo, removeRepos } from './throwaway-repo'

const SCRIPT = readFileSync(resolve(import.meta.dirname, '../install.sh'), 'utf8')

// Everything happens in here: a home, a mods folder, a repository and a worktree of it. The real ~/.claude is never named.
let root: string
let main: string
let branch: string
const claude = () => join(root, 'home/.claude')
const settingsFile = () => join(claude(), 'settings.json')
const backups = () => join(claude(), 'backups')
const link = () => join(root, 'mods/fleet-street')

const makeCheckout = (name: string, plugin = 'fleet-street') => {
  const repo = makeRepo(join(root, name))
  repo.write('.claude-plugin/plugin.json', JSON.stringify({ name: plugin }))
  repo.write('hooks/hooks.json', '{}')
  repo.write('install.sh', SCRIPT)
  repo.commit('the plugin')
  return repo
}
const run = (args: string[], { cwd = root, env = {} }: { cwd?: string; env?: Record<string, string> } = {}) =>
  spawnSync('bash', [join(main, 'install.sh'), ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: join(root, 'home'), CLAUDE_MODS_DIR: join(root, 'mods'), ...env },
  })
const install = (...args: string[]) => run(args).status
const settings = () => JSON.parse(readFileSync(settingsFile(), 'utf8')) as unknown
const loading = (...folders: string[]) => ({ theme: 'dark', env: { CLAUDE_CODE_PLUGIN_DIRS: folders.join(':') } })
const linkTo = (target: string) => {
  mkdirSync(dirname(link()), { recursive: true })
  symlinkSync(target, link())
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'fleet-street-install-')))
  mkdirSync(claude(), { recursive: true })
  writeFileSync(settingsFile(), JSON.stringify(loading('/other/plugin')))
  const repo = makeCheckout('main checkout')
  main = repo.folder
  branch = join(root, 'a worktree')
  repo.git('worktree', 'add', '--quiet', '-b', 'topic', branch)
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})
afterAll(removeRepos)

describe('a plain install', () => {
  test('links its own checkout and adds one settings entry, however often it runs', () => {
    expect(install()).toBe(0)
    expect(install()).toBe(0)
    expect(readlinkSync(link())).toBe(main)
    expect(settings()).toEqual(loading('/other/plugin', link()))
  })

  test('writes a settings file where there is none', () => {
    rmSync(settingsFile())
    expect(install()).toBe(0)
    expect(readlinkSync(link())).toBe(main)
    expect(settings()).toEqual({ env: { CLAUDE_CODE_PLUGIN_DIRS: link() } })
  })

  test('moves a real folder in the way to the backups, whole', () => {
    mkdirSync(join(link(), 'inner'), { recursive: true })
    writeFileSync(join(link(), 'inner/kept.txt'), 'kept')
    expect(install()).toBe(0)
    expect(readlinkSync(link())).toBe(main)
    const [moved = ''] = readdirSync(backups()).filter(name => name.startsWith('fleet-street.'))
    expect(readFileSync(join(backups(), moved, 'inner/kept.txt'), 'utf8')).toBe('kept')
  })
})

describe('--dev', () => {
  test('points the link at a worktree, and a plain install points it back, leaving the settings alone', () => {
    install()
    const before = readFileSync(settingsFile(), 'utf8')
    expect(install('--dev', branch)).toBe(0)
    expect(readlinkSync(link())).toBe(branch)
    expect(install()).toBe(0)
    expect(readlinkSync(link())).toBe(main)
    expect(readFileSync(settingsFile(), 'utf8')).toBe(before)
  })

  test('takes a bare relative path from the folder it runs in, whatever CDPATH says', () => {
    install()
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(join(elsewhere, basename(branch)), { recursive: true })
    expect(run(['--dev', basename(branch)], { env: { CDPATH: elsewhere } }).status).toBe(0)
    expect(readlinkSync(link())).toBe(branch)
  })

  test('refuses anything but the top folder of a fleet-street checkout', () => {
    install()
    const other = makeCheckout('another plugin', 'other').folder
    const copy = makeCheckout('a plain copy').folder
    rmSync(join(copy, '.git'), { recursive: true })
    for (const args of [[], [''], [join(root, 'missing')], [other], [copy], [join(branch, 'hooks')]]) {
      expect(install('--dev', ...args)).toBe(1)
      expect(readlinkSync(link())).toBe(main)
    }
  })

  test('refuses before the banner is installed', () => {
    expect(install('--dev', branch)).toBe(1)
    expect(existsSync(link())).toBe(false)
    expect(settings()).toEqual(loading('/other/plugin'))
  })

  test('a plain install recovers the link once the worktree it points at is gone', () => {
    install()
    install('--dev', branch)
    rmSync(branch, { recursive: true })
    expect(install()).toBe(0)
    expect(readlinkSync(link())).toBe(main)
  })
})

test.each(['the main checkout', 'a worktree', 'a deleted worktree'])(
  '--uninstall removes the link and its settings entry when it points at %s',
  where => {
    install()
    if (where !== 'the main checkout') install('--dev', branch)
    if (where === 'a deleted worktree') rmSync(branch, { recursive: true })
    expect(install('--uninstall')).toBe(0)
    expect(() => readlinkSync(link())).toThrow()
    expect(settings()).toEqual(loading('/other/plugin'))
    expect(existsSync(main)).toBe(true)
  },
)

describe.each(['a plain install', '--dev', '--uninstall'])('%s', mode => {
  const args = () => (mode === '--dev' ? [mode, branch] : mode === '--uninstall' ? [mode] : [])

  test("leaves someone else's link alone", () => {
    const other = makeCheckout('another plugin', 'other').folder
    linkTo(other)
    expect(install(...args())).toBe(1)
    expect(readlinkSync(link())).toBe(other)
    expect(settings()).toEqual(loading('/other/plugin'))
  })

  test("leaves a broken link the settings don't load alone, and says so", () => {
    linkTo('/gone/elsewhere')
    const { status, stderr } = run(args())
    expect(status).toBe(1)
    expect(stderr).toContain('leaving it alone')
    expect(readlinkSync(link())).toBe('/gone/elsewhere')
    expect(settings()).toEqual(loading('/other/plugin'))
  })

  test.each(['{ "env": ', '', '[]', '{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": 7 } }'])('changes nothing when the settings file holds %j', content => {
    // Installed already and, for a plain install, pointed elsewhere: each mode has something it would change.
    install()
    if (mode === 'a plain install') install('--dev', branch)
    const before = readlinkSync(link())
    writeFileSync(settingsFile(), content)
    expect(install(...args())).toBe(1)
    expect(readlinkSync(link())).toBe(before)
    expect(readFileSync(settingsFile(), 'utf8')).toBe(content)
  })
})

describe('the settings file', () => {
  test('keeps its mode', () => {
    chmodSync(settingsFile(), 0o600)
    install()
    expect(settings()).toEqual(loading('/other/plugin', link()))
    expect(statSync(settingsFile()).mode & 0o777).toBe(0o600)
  })

  test('is edited where it really is when settings.json is a link', () => {
    const real = join(root, 'dotfiles/settings.json')
    mkdirSync(dirname(real))
    writeFileSync(real, JSON.stringify(loading('/other/plugin')))
    rmSync(settingsFile())
    symlinkSync('../../dotfiles/settings.json', settingsFile())
    for (const [args, folders] of [
      [[], ['/other/plugin', link()]],
      [['--uninstall'], ['/other/plugin']],
    ] as const) {
      expect(install(...args)).toBe(0)
      expect(readlinkSync(settingsFile())).toBe('../../dotfiles/settings.json')
      expect(JSON.parse(readFileSync(real, 'utf8'))).toEqual(loading(...folders))
    }
    expect(readdirSync(dirname(real))).toEqual(['settings.json'])
  })

  test("never goes through a settings.json.tmp, which could be someone else's", () => {
    writeFileSync(`${settingsFile()}.tmp`, 'theirs')
    install()
    expect(readFileSync(`${settingsFile()}.tmp`, 'utf8')).toBe('theirs')
  })

  test('is left as it was, with nothing beside it, when it cannot be replaced', () => {
    const bin = join(root, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'mv'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    expect(run([], { env: { PATH: `${bin}:${process.env.PATH ?? ''}` } }).status).toBe(1)
    expect(settings()).toEqual(loading('/other/plugin'))
    expect(readdirSync(claude()).sort()).toEqual(['backups', 'settings.json'])
  })
})

test('refuses an option it does not know', () => {
  expect(install('--dve', branch)).toBe(1)
  expect(existsSync(link())).toBe(false)
})
