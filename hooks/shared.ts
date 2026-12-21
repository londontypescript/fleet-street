import type { EngineInterface } from 'claude-code'

import type { Pr } from '../types'
import { PR_BACKOFF_MS } from './gh'

// GitHub answers are shared by every session through small files, one per resource: the open PRs of each
// branch, the open milestones, the latest runs, and each base branch's required checks from each source. Every
// session runs its own copy of this mod, so without them four sessions on one repository asked GitHub the same
// things four times. Each file holds its last good answer and when it came (`at`), the last failure and when
// (`failedAt`), and when a session last set out to fetch it (`attemptAt`). A session fetches a resource only
// when its answer is due and no other session set out for it in the last ATTEMPT_MS; two sessions that set out
// at once both fetch, which costs a request but never a wrong answer. A file torn by a crash or by two writers
// fails to parse and counts as missing, so it's fetched again.
export type PrFail = { kind: 'unavailable' | 'stale' | 'rate'; reason: string }
// askedAt: when the fetch that gave the answer set out, which says which of two answers is newer.
export type Shared<T> = { v: 1; at: number; askedAt?: number; failedAt: number; failure: PrFail | null; attemptAt: number; data: T | null }
// A PR as shared: its checks are summarised by each session against the required checks it reads.
export type SharedPr = Omit<Pr, 'checks'> & { base: string; rollup: unknown }

// Another session's fetch is waited for this long; a fetch is up to two gh calls of 15 s at most.
const ATTEMPT_MS = 30_000
// A failed fetch is tried again after this long (a rate limit holds off every fetch for PR_BACKOFF_MS).
const RETRY_MS = 60_000
// An answer this old counts as stale whatever the failures say: whoever was fetching it has stopped.
export const SHARED_STALE_MS = 5 * 60_000
// A required-checks answer that can't be refreshed counts for this long, then for nothing.
export const REQUIRED_KEEP_MS = 30 * 60_000
// At most this many fetches run at once in one session.
export const FETCHES = 4

// FNV-1a, as eight hex digits: a branch's file name, so `feat/x` and `Feat/x` never share one.
const hashOf = (text: string) => {
  let h = 0x811c9dc5
  for (const ch of text) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0
  return h.toString(16).padStart(8, '0')
}
// A readable, safe start of the name for whoever looks in the folder, then its hash.
export const fileName = (kind: string, name: string) => `${kind}-${name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 40)}-${hashOf(name)}.json`

// The folder the shared files go in: fleet-street/github under Claude's configuration folder (CLAUDE_CONFIG_DIR,
// else .claude in the home folder), else the plugin's own .cache. One folder per repository, by its slug in
// lower case, as GitHub's names are.
let cacheRoot: string | undefined
async function sharedRoot($: EngineInterface) {
  if (cacheRoot === undefined) cacheRoot = `${(await configRoot($)) ?? `${$.plugin.root}/.cache`}/fleet-street/github`
  return cacheRoot
}
// Claude's configuration folder: CLAUDE_CONFIG_DIR, else .claude in the home folder; null with neither.
export async function configRoot($: EngineInterface) {
  const config = await $.env.get('CLAUDE_CONFIG_DIR')
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  const base = config || (home ? `${home.replace(/[\\/]+$/, '')}/.claude` : null)
  return base === null ? null : base.replace(/[\\/]+$/, '')
}
export async function repoFolder($: EngineInterface, slug: string) {
  return `${await sharedRoot($)}/${slug.toLowerCase().replace('/', '__')}`
}

// The last good copy of each file this session read or wrote, for when the file can't be read or parsed.
const sharedKnown = new Map<string, Shared<unknown>>()
let cacheLogged = ''
export function logCache($: EngineInterface, what: string) {
  if (what !== cacheLogged) {
    cacheLogged = what
    $.ui.log(`fleet-street: shared cache: ${what}`)
  }
}

export async function readShared<T>($: EngineInterface, path: string): Promise<Shared<T> | null> {
  try {
    const s = JSON.parse(await $.fs.read(path)) as Shared<T>
    if (s?.v === 1 && typeof s.at === 'number' && typeof s.failedAt === 'number' && typeof s.attemptAt === 'number') {
      sharedKnown.set(path, s)
      return s
    }
  } catch {
    // Missing, or torn: what this session last saw stands in, else nothing.
  }
  return (sharedKnown.get(path) as Shared<T> | undefined) ?? null
}

async function writeShared<T>($: EngineInterface, path: string, s: Shared<T>) {
  sharedKnown.set(path, s)
  await $.fs.write(path, JSON.stringify(s)).catch(err => logCache($, `could not write ${path}: ${err}`))
}

const EMPTY: Shared<never> = { v: 1, at: 0, failedAt: 0, failure: null, attemptAt: 0, data: null }

// Whether a resource needs fetching: never fetched, its answer older than `every`, or its last failure older
// than RETRY_MS; but not while another session set out for it less than ATTEMPT_MS ago.
export const isDue = (s: Shared<unknown> | null, every: number, t: number) => {
  if (!s) return true
  if (s.attemptAt > Math.max(s.at, s.failedAt) && t - s.attemptAt < ATTEMPT_MS) return false
  return s.failedAt > s.at ? t - s.failedAt >= RETRY_MS : t - s.at >= every
}

// The account's rate limit is shared by every repository, so a rate-limit reply holds off every fetch.
export async function backoffFile($: EngineInterface) {
  return `${await sharedRoot($)}/backoff.json`
}

// Fetches one resource: marks the file as being fetched, runs `fetch`, and writes its answer or its failure,
// keeping the last good answer. An answer that lands after one from a fetch that set out later is dropped.
export async function fetchShared<T>($: EngineInterface, path: string, fetch: (before: T | null) => Promise<{ data: T } | { failure: PrFail }>) {
  const started = Date.now()
  const before = (await readShared<T>($, path)) ?? EMPTY
  await writeShared($, path, { ...before, attemptAt: started })
  const got = await fetch(before.data)
  const now = (await readShared<T>($, path)) ?? before
  const newer = (now.askedAt ?? 0) > started
  if ('data' in got) {
    if (newer) return
    await writeShared($, path, { ...now, v: 1, at: Date.now(), askedAt: started, failure: null, data: got.data })
    return
  }
  if (got.failure.kind === 'rate') {
    await $.fs.write(await backoffFile($), JSON.stringify({ until: Date.now() + PR_BACKOFF_MS })).catch(() => {})
  }
  if (newer) return
  await writeShared($, path, { ...now, failedAt: Date.now(), failure: got.failure })
}
