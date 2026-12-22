import { describe, expect, test } from 'claude-code/testing'

import type { Checks } from '../../types'
import { ago, drawFrom, shapesOf } from './drawing'

// Each row's shapes from a wide banner to a narrow one, in the order the README gives.
const SLOW = { timeoutMs: 60_000 }
const labelled = (label: string) => (row: string) => row.startsWith(`${label} `)

describe('as the banner narrows', () => {
  test('the top row loses the owner and folder, the headline, the bar, then the milestone', SLOW, async ($, on) => {
    drawFrom(on, {
      repoName: { owner: 'londontypescript', name: 'fleet-street', folder: 'pin-worktree' },
      prs: {
        kind: 'ok',
        prs: [],
        runs: [],
        stale: false,
        milestone: { title: '0.2.0', url: '', closed: 3, total: 22, headline: 'Agent rules and the merge loop for every project' },
      },
    })
    expect(await shapesOf($, row => row.includes('fleet-street'))).toEqual([
      'londontypescript/ fleet-street · pin-worktree ms 0.2.0 BAR 3/22 Agent rules and the merge loop for every project',
      'fleet-street ms 0.2.0 BAR 3/22 Agent rules and the merge loop for every project',
      'fleet-street ms 0.2.0 BAR 3/22 Agent rules and the merge loop…',
      'fleet-street ms 0.2.0 BAR 3/22 Agent rules and…',
      'fleet-street ms 0.2.0 BAR 3/22',
      'fleet-street ms 0.2.0 3/22',
      'fleet-street',
    ])
  })

  const status = { branch: 'topic', timerStart: ago(26), diff: { kind: 'ok', files: 8, added: 152, deleted: 32, clean: false } } as const

  test('the status row loses the date, the time of day, then the diff', SLOW, async ($, on) => {
    drawFrom(on, status)
    expect(await shapesOf($, row => row.startsWith('⎇'))).toEqual([
      '⎇ topic 8 files +152 −32 Sat 2 Jan 18:42 time 26m',
      '⎇ topic 8 files +152 −32 18:42 time 26m',
      '⎇ topic 8 files +152 −32 time 26m',
      '⎇ topic time 26m',
    ])
  })

  test('the status row cuts a track to the room left, its title first, then loses it before the diff', SLOW, async ($, on) => {
    const title = "Let's Go (feat. Yelawolf, Twista & Busta Rhymes)"
    drawFrom(on, { ...status, nowPlaying: { title, artist: 'Trick Daddy' } })
    const shapes = await shapesOf($, row => row.startsWith('⎇'))
    const tracks = shapes.filter(shape => shape?.includes('♪'))

    expect(shapes[0]).toBe(`⎇ topic 8 files +152 −32 ♪ ${title} — Trick Daddy time 26m`)
    expect(shapes.slice(tracks.length)).toEqual(['⎇ topic 8 files +152 −32 time 26m', '⎇ topic time 26m'])
    for (const track of tracks) {
      const [, cutTitle = '', artist = ''] = /♪ (.+) — (.+) time/.exec(track ?? '') ?? []
      expect(track).toStartWith('⎇ topic 8 files +152 −32 ♪ ')
      expect(`${cutTitle} — ${artist}`.length).toBeGreaterThanOrEqual(16)
      // The artist is cut only once the title is down to its last eight characters.
      if (artist !== 'Trick Daddy') expect(cutTitle.length).toBeLessThanOrEqual(8)
    }
  })

  test('subs cuts its names, then counts by what they do', SLOW, async ($, on) => {
    const sub = (name: string, status: 'working' | 'background' | 'waiting' | 'needsYou') => ({ id: name, name, link: '', status, lastAt: ago(3) })
    drawFrom(on, {
      subs: [
        sub('Port the gate to the new workspace layout', 'working'),
        { ...sub('Review the merge queue on windows', 'background'), ag: 1, bg: 2 },
        sub('Write the release notes for 0.4.0', 'waiting'),
        sub('Choose the licence and its holder', 'needsYou'),
      ],
    })
    expect(await shapesOf($, labelled('subs'))).toEqual([
      'subs ⚠ Choose the licence and its holder 3m │ ● Port the gate to the new workspace layout 3m │ ◐ Review the merge queue on windows 1x ag 2x bg 3m │ ○ Write the release notes for 0.4.0 3m',
      'subs ⚠ Choose the licence and… 3m │ ● Port the gate to the ne… 3m │ ◐ Review the merge queue… 1x ag 2x bg 3m │ ○ Write the release notes… 3m',
      'subs ⚠ Choose the… 3m │ ● Port the ga… 3m │ ◐ Review the… 1x ag 2x bg 3m │ ○ Write the r… 3m',
      'subs ● 1 working │ ◐ 1 background │ ○ 1 waiting │ ⚠ 1 needs you',
      'subs ●1 ◐1 ○1 ⚠1',
      undefined,
    ])
  })

  test('ag cuts its descriptions, leaves them out, groups by model, then counts', SLOW, async ($, on) => {
    drawFrom(on, {
      agents: [
        { id: 'a', description: 'Split the banner into its modules', status: 'running', model: 'Opus High', firstSeen: ago(12) },
        { id: 'b', description: 'Check every link in the documents', status: 'waiting', model: 'Opus High', firstSeen: ago(5) },
        { id: 'c', description: 'Copy the fixtures into the worktree', status: 'failed', model: 'Haiku', firstSeen: ago(9), endedAt: ago(8) },
      ],
      bgTasks: [{ id: 'd', label: 'Review the pull request adversarially', model: 'Sol High', startedAt: ago(4) }],
    })
    expect(await shapesOf($, labelled('ag'))).toEqual([
      'ag Split the banner into its modules Opus High ● 12m │ Check every link in the documents Opus High ○ 5m │ Copy the fixtures into the worktree Haiku ✗ 1m │ Review the pull request adversarially Sol High ● 4m',
      'ag Split the banner into i… Opus High ● 12m │ Check every link in the… Opus High ○ 5m │ Copy the fixtures into… Haiku ✗ 1m │ Review the pull request… Sol High ● 4m',
      'ag Split the b… Opus High ● 12m │ Check every… Opus High ○ 5m │ Copy the fi… Haiku ✗ 1m │ Review the… Sol High ● 4m',
      'ag Opus High ● 12m │ Opus High ○ 5m │ Haiku ✗ 1m │ Sol High ● 4m',
      'ag Opus High ×2 ● │ Haiku ×1 ✗ │ Sol High ×1 ●',
      'ag ×4 ✗',
      undefined,
    ])
  })

  test('bg cuts its labels, keeps the first ones and +N, then counts with the oldest age', SLOW, async ($, on) => {
    drawFrom(on, {
      bgTasks: [
        { id: 'a', label: 'Serve the documentation site for the preview', startedAt: ago(3) },
        { id: 'b', label: 'Watch the pull request until its checks finish', startedAt: ago(41) },
        { id: 'c', label: 'Rebuild the types whenever a module changes', startedAt: ago(7) },
      ],
    })
    expect(await shapesOf($, labelled('bg'))).toEqual([
      'bg Serve the documentation site for the preview 3m │ Watch the pull request until its checks finish 41m │ Rebuild the types whenever a module changes 7m',
      'bg Serve the documentation site fo… 3m │ Watch the pull request until it… 41m │ Rebuild the types whenever a mo… 7m',
      'bg Serve the docum… 3m │ Watch the pull… 41m │ Rebuild the typ… 7m',
      'bg Serve the docum… 3m │ Watch the pull… 41m │ +1',
      'bg Serve the docum… 3m │ +2',
      'bg ×3 41m',
      undefined,
    ])
  })

  test("wt cuts its names, keeps the first ones and +N, then counts, a subagent's worktree never among them", SLOW, async ($, on) => {
    const tree = (name: string, agent = false) => ({ path: `/w/${name}`, name, branch: name, agent })
    drawFrom(on, {
      worktrees: [
        tree('feat/desktop-notifications'),
        tree('worktree-agent-0123abc', true),
        tree('fix/windows-line-endings'),
        tree('docs/readme-rewrite-for-0.3.0'),
      ],
    })
    expect(await shapesOf($, labelled('wt'))).toEqual([
      'wt feat/desktop-notifications │ fix/windows-line-endings │ docs/readme-rewrite-for-0.3.0',
      'wt feat/desktop-notificati… │ fix/windows-line-endings │ docs/readme-rewrite-for…',
      'wt feat/deskto… │ fix/windows… │ docs/readme…',
      'wt feat/deskto… │ fix/windows… │ +1',
      'wt feat/deskto… │ +2',
      'wt ×3',
      undefined,
    ])
  })

  const failing: Checks = { state: 'fail', passed: 3, total: 6, running: false, failed: ['windows', 'macos', 'title'] }
  const passing: Checks = { state: 'pass', passed: 4, total: 4, running: false, failed: [] }

  test('pr cuts its titles and names fewer failed checks, leaves the titles out, then counts', SLOW, async ($, on) => {
    const pr = { url: '', branch: 'topic', draft: false }
    drawFrom(on, {
      prs: {
        kind: 'ok',
        runs: [],
        milestone: null,
        stale: false,
        prs: [
          { ...pr, number: 31, title: 'Set fleet-street up with temple-bar 0.4.0', checks: failing },
          { ...pr, number: 32, title: 'Rewrite the README for its next release', checks: passing, conflict: true },
        ],
      },
    })
    expect(await shapesOf($, labelled('pr'))).toEqual([
      'pr #31 Set fleet-street up with temple-bar 0.4.0 ✗ 3/6 windows, macos +1 │ #32 Rewrite the README for its next release ⚠ ✓ 4/4',
      'pr #31 Set fleet-street up with temple… ✗ 3/6 windows +2 │ #32 Rewrite the README for its next… ⚠ ✓ 4/4',
      'pr #31 Set fleet-street up with temple… ✗ 3/6 │ #32 Rewrite the README for its next… ⚠ ✓ 4/4',
      'pr #31 Set fleet-stree… ✗ 3/6 │ #32 Rewrite the REA… ⚠ ✓ 4/4',
      'pr #31 ✗ 3/6 │ #32 ⚠ ✓ 4/4',
      'pr ×2 ⚠ ✗',
      undefined,
    ])
  })

  test('ci cuts its names and names fewer failed jobs, leaves those out, then counts', SLOW, async ($, on) => {
    drawFrom(on, {
      prs: {
        kind: 'ok',
        prs: [],
        milestone: null,
        stale: false,
        runs: [
          { id: 1, workflow: 'Publish the packages to npm', url: '', checks: failing, doneAt: ago(2) },
          { id: 2, workflow: 'Check the release on every platform', url: '', checks: passing },
        ],
      },
    })
    expect(await shapesOf($, labelled('ci'))).toEqual([
      'ci Publish the packages to npm ✗ 3/6 windows, macos +1 │ Check the release on every platform ✓ 4/4',
      'ci Publish the packages to… ✗ 3/6 windows +2 │ Check the release on ev… ✓ 4/4',
      'ci Publish the… ✗ 3/6 windows +2 │ Check the r… ✓ 4/4',
      'ci Publish the… ✗ 3/6 │ Check the r… ✓ 4/4',
      'ci ×2 ✗',
      undefined,
    ])
  })
})
