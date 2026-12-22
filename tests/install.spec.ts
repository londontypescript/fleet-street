import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'vitest'

const SCRIPT = readFileSync(resolve(import.meta.dirname, '../install.sh'), 'utf8')

// Everything happens in here: a home, a mods folder and two checkouts. The real ~/.claude is never named.
let root: string
let main: string
let branch: string
const settingsFile = () => join(root, 'home/.claude/settings.json')
const link = () => join(root, 'mods/fleet-street')

const makeCheckout = (name: string, plugin = 'fleet-street') => {
  const folder = join(root, name)
  for (const inner of ['.git', '.claude-plugin', 'hooks']) mkdirSync(join(folder, inner), { recursive: true })
  writeFileSync(join(folder, '.claude-plugin/plugin.json'), JSON.stringify({ name: plugin }))
  writeFileSync(join(folder, 'hooks/hooks.json'), '{}')
  writeFileSync(join(folder, 'install.sh'), SCRIPT)
  return folder
}
const install = (...args: string[]) =>
  spawnSync('bash', [join(main, 'install.sh'), ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: join(root, 'home'), CLAUDE_MODS_DIR: join(root, 'mods') },
  }).status
const settings = () => JSON.parse(readFileSync(settingsFile(), 'utf8')) as unknown
const loading = (...folders: string[]) => ({ theme: 'dark', env: { CLAUDE_CODE_PLUGIN_DIRS: folders.join(':') } })

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'fleet-street-install-')))
  mkdirSync(dirname(settingsFile()), { recursive: true })
  writeFileSync(settingsFile(), JSON.stringify(loading('/other/plugin')))
  main = makeCheckout('main checkout')
  branch = makeCheckout('a worktree')
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

test('installs a link to its own checkout and one settings entry, however often it runs', () => {
  expect(install()).toBe(0)
  expect(install()).toBe(0)
  expect(readlinkSync(link())).toBe(main)
  expect(settings()).toEqual(loading('/other/plugin', link()))
})

describe('--dev', () => {
  test('points the link at another checkout, and a plain install points it back, leaving the settings alone', () => {
    install()
    const before = readFileSync(settingsFile(), 'utf8')
    expect(install('--dev', branch)).toBe(0)
    expect(readlinkSync(link())).toBe(branch)
    expect(install()).toBe(0)
    expect(readlinkSync(link())).toBe(main)
    expect(readFileSync(settingsFile(), 'utf8')).toBe(before)
  })

  test('refuses anything but the top folder of a fleet-street checkout', () => {
    install()
    const other = makeCheckout('another plugin', 'other')
    const copy = makeCheckout('a plain copy')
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

describe('--uninstall', () => {
  test.each(['the main checkout', 'a worktree', 'a deleted worktree'])('removes the link and its settings entry when it points at %s', where => {
    install()
    if (where !== 'the main checkout') install('--dev', branch)
    if (where === 'a deleted worktree') rmSync(branch, { recursive: true })
    expect(install('--uninstall')).toBe(0)
    expect(() => readlinkSync(link())).toThrow()
    expect(settings()).toEqual(loading('/other/plugin'))
    expect(existsSync(main)).toBe(true)
  })
})

test("leaves someone else's link alone", () => {
  const other = makeCheckout('another plugin', 'other')
  mkdirSync(dirname(link()))
  symlinkSync(other, link())
  for (const args of [[], ['--dev', branch], ['--uninstall']]) expect(install(...args)).toBe(1)
  expect(readlinkSync(link())).toBe(other)
  expect(settings()).toEqual(loading('/other/plugin'))
})

test('refuses an option it does not know', () => {
  expect(install('--dve', branch)).toBe(1)
  expect(existsSync(link())).toBe(false)
})
