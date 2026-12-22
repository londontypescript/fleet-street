import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { RecentSession } from '../types'

// The three most recently updated other sessions, across every project, newest first; null until a scan
// finds the desktop app's session records (never, on a machine without the desktop app).
const recent = atom({ plugin: 'fleet-street', key: 'recent' } as const, null as RecentSession[] | null)

const RECENT_COUNT = 3

// What one desktop session record says, kept until the file changes.
export type SessionRecord = {
  id: string
  cliId?: string
  title: string
  createdAt: number
  updatedAt: number
  archived: boolean
  cwd?: string
  // The desktop session that started this one, when one did, and the short name it was started with.
  parent?: string
  spawnName?: string
  // Its last turn ended blocked on the person (the turn's wrap-up said so).
  needsUser: boolean
}
const records = new Map<string, { mtimeMs: number; record: SessionRecord | null }>()
const realPaths = new Map<string, string>()

// A path with its symlinks resolved; null when it can't be, and then asked again next time.
export async function realPath($: EngineInterface, path: string) {
  if (!realPaths.has(path)) {
    const stat = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
    if (stat?.realPath) realPaths.set(path, stat.realPath)
  }
  return realPaths.get(path) ?? null
}

const parseRecord = (text: string): SessionRecord | null => {
  try {
    const s = JSON.parse(text)
    const at = s.lastActivityAt ?? s.createdAt
    if (typeof s.sessionId !== 'string' || !at) return null
    return {
      id: s.sessionId,
      cliId: typeof s.cliSessionId === 'string' ? s.cliSessionId : undefined,
      title: String(s.title || 'Untitled')
        .split(/\s+/)
        .filter(Boolean)
        .join(' '),
      createdAt: Number(s.createdAt ?? at),
      updatedAt: Number(at),
      archived: Boolean(s.isArchived),
      cwd: typeof s.cwd === 'string' ? s.cwd : undefined,
      parent: typeof s.spawnedFrom?.sessionId === 'string' ? s.spawnedFrom.sessionId : undefined,
      spawnName: typeof s.spawnedFrom?.name === 'string' && s.spawnedFrom.name ? s.spawnedFrom.name : undefined,
      // The wrap-up holds the question it put to the person (true in older records).
      needsUser: Boolean(s.turnWrapUp?.needsUser),
    }
  } catch {
    return null
  }
}

export type DesktopOs = 'windows' | 'macos' | 'linux'
type SessionsRoot = { os: DesktopOs; path: string }

// Where the desktop app keeps its session records: its Electron data folder, which each OS places
// differently, then claude-code-sessions. The plugin API names no OS, so each candidate is tried in
// turn; null when none exists (no desktop app on this machine).
async function findSessionsRoot($: EngineInterface): Promise<SessionsRoot | null> {
  const appData = await $.env.get('APPDATA')
  const home = await $.env.get('HOME')
  const xdg = await $.env.get('XDG_CONFIG_HOME')
  const candidates: SessionsRoot[] = []
  if (appData) candidates.push({ os: 'windows', path: `${appData}/Claude` })
  if (home) candidates.push({ os: 'macos', path: `${home}/Library/Application Support/Claude` })
  if (xdg || home) candidates.push({ os: 'linux', path: `${xdg || `${home}/.config`}/Claude` })
  for (const c of candidates) {
    const path = `${c.path}/claude-code-sessions`
    if (await $.fs.exists(path)) return { os: c.os, path }
  }
  return null
}

export let sessionsRoot: SessionsRoot | null | undefined
// Whether the recent-sessions row is shown (this session's /toggle-sessions choice, else the option); while
// it is hidden nothing is scanned.
let sessionsVisible = false
export const setSessionsVisible = (visible: boolean) => {
  sessionsVisible = visible
}
let recentRunning = false

// The desktop app's own session records (<root>/<account>/<org>/local_*.json), scanned for the latest
// unarchived sessions other than this one, whatever their folder. Only files changed since the last scan
// are read again. With no desktop app the list is null and the row is not drawn.
export async function refreshRecent($: EngineInterface) {
  if (!sessionsVisible || recentRunning) return
  recentRunning = true
  try {
    await scanRecent($)
  } finally {
    recentRunning = false
  }
}

// The desktop app's own session records (<root>/<account>/<org>/local_*.json). Only files changed since the
// last read are read again. null when there's no desktop app.
export async function readRecords($: EngineInterface): Promise<SessionRecord[] | null> {
  if (sessionsRoot === undefined || sessionsRoot === null) sessionsRoot = await findSessionsRoot($)
  if (sessionsRoot === null) return null
  const { path: root } = sessionsRoot
  const dirsOf = async (path: string) => (await $.fs.list(path).catch(() => [])).filter(d => d.kind === 'dir').map(d => `${path}/${d.name}`)

  const found: SessionRecord[] = []
  const seen = new Set<string>()
  for (const account of await dirsOf(root)) {
    for (const org of await dirsOf(account)) {
      for (const f of await $.fs.list(org).catch(() => [])) {
        if (f.kind !== 'file' || !/^local_.*\.json$/.test(f.name)) continue
        const path = `${org}/${f.name}`
        seen.add(path)
        let cached = records.get(path)
        if (!cached || cached.mtimeMs !== f.mtimeMs) {
          const text = await $.fs.read(path).catch(() => null)
          cached = { mtimeMs: f.mtimeMs, record: text === null ? null : parseRecord(text) }
          records.set(path, cached)
        }
        if (cached.record) found.push(cached.record)
      }
    }
  }
  for (const path of records.keys()) if (!seen.has(path)) records.delete(path)
  return found
}

// The latest unarchived sessions other than this one, whatever their folder. With no desktop app the list is
// null and the row is not drawn.
async function scanRecent($: EngineInterface) {
  const list = await readRecords($)
  if (list === null) {
    if ((await read($, recent)) !== null) await update($, recent, () => null)
    return
  }
  const current = await $.session.id()
  const found = list
    .filter(r => !r.archived && !(r.cliId !== undefined && r.cliId === current))
    .map(r => ({ id: r.id, title: r.title, updatedAt: r.updatedAt, link: `claude://claude.ai/epitaxy/${r.id}` }))

  const next = found.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT_COUNT)
  const key = (list: RecentSession[] | null) => (list ?? []).map(r => `${r.id}|${r.title}|${r.updatedAt}`).join()
  const shown = await read($, recent)
  if (shown === null || key(next) !== key(shown)) await update($, recent, () => next)
}
