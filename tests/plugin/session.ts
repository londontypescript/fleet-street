import type { On } from 'claude-code'
import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const TOP = '/repos/fleet-street'

// What git and gh answer in this session's repository, by the command they're given; any other command fails.
const ANSWERS: Record<string, unknown> = {
  'git rev-parse --show-toplevel': `${TOP}\n`,
  'git branch --show-current': 'topic\n',
  'git remote get-url origin': 'git@github.com:londontypescript/fleet-street.git\n',
  'git worktree list --porcelain': [
    `worktree ${TOP}\nHEAD 1111111\nbranch refs/heads/topic`,
    'worktree /repos/other\nHEAD 2222222\nbranch refs/heads/feat/other',
    `worktree ${TOP}/.claude/worktrees/agent-1\nHEAD 3333333\nbranch refs/heads/worktree-agent-0123abc`,
  ].join('\n\n'),
  'git rev-parse --verify --quiet refs/remotes/origin/main^{commit}': '4444444\n',
  'git merge-base HEAD refs/remotes/origin/main': '4444444\n',
  'git diff --numstat -z 4444444': '5\t1\ta.txt\u00002\t0\tb.txt\0',
  'git ls-files --others --exclude-standard -z': '',
  'gh pr list -R londontypescript/fleet-street --head topic': [
    {
      number: 31,
      title: 'Add the tests',
      url: 'https://github.com/londontypescript/fleet-street/pull/31',
      headRefName: 'topic',
      baseRefName: 'main',
      isDraft: false,
      isCrossRepository: false,
      mergeable: 'MERGEABLE',
      statusCheckRollup: [{ name: 'gate', status: 'COMPLETED', conclusion: 'SUCCESS' }],
    },
  ],
  'gh pr list -R londontypescript/fleet-street --head feat/other': [],
  'gh run list': [],
  'gh api repos/londontypescript/fleet-street/milestones': [
    { number: 1, title: '0.2.0', html_url: 'https://github.com/m/1', closed_issues: 3, open_issues: 19, description: 'A fresh start: more' },
  ],
}
const answerTo = (command: string) => {
  const known = Object.keys(ANSWERS).find(start => (start.startsWith('gh ') ? command.startsWith(start) : command === start))
  const answer = known === undefined ? undefined : ANSWERS[known]
  return {
    exitCode: answer === undefined ? 1 : 0,
    stdout: typeof answer === 'string' ? answer : JSON.stringify(answer ?? ''),
    stderr: '',
    isStdoutTruncated: false,
    isStderrTruncated: false,
  }
}

const AGENT = {
  id: 'a1',
  description: 'Write the specs',
  type: 'general-purpose',
  status: 'running',
  kind: 'local_agent',
  taskStatus: 'running',
  hasRow: true,
  label: 'Write the specs',
  startTime: 0,
  cwd: TOP,
  tokenCount: 0,
  tokenSamples: [] as number[],
} as const

// A session on a branch of a GitHub repository, with files, git, gh and the clock kept in memory, started and given time
// to gather what the banner shows. `stored` is what the plugin kept from an earlier session; `ran` is every command it
// has run.
export const startSession = async ($: Engine, on: On, stored: Record<string, unknown> = {}) => {
  const files = new Map<string, string>()
  const ran: string[] = []
  const commands: string[] = []
  const clock = mock.clock(on)
  mock.store(on, stored)
  mock.env(on, { HOME: '/home/person' })
  on('process.run', (_, e) => {
    ran.push(e.argv.join(' '))
    return { value: answerTo(e.argv.join(' ')) }
  })
  on('fs.read', (_, e) => {
    const text = files.get(e.path)
    return text === undefined ? { deny: 'no such file' } : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.exists', (_, e) => ({ value: files.has(e.path) }))
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', () => ({ deny: 'no such file' }))
  on('ui.log', () => ({ value: undefined }))
  on('command.register', (_, e) => {
    commands.push(e.name)
    return { value: { command: e.name } }
  })
  on('session.id', () => ({ value: 'session-1' }))
  on('session.cwd', () => ({ value: TOP }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 310_000, window: 1_000_000, percent: 31 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 42 },
        { kind: 'seven_day', percentUsed: 91 },
      ],
    },
  }))
  on('agent.list', () => ({ value: [AGENT] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' } }))

  await $.session.start({ cwd: TOP, surface: 'terminal', isInteractive: true })
  await clock.settle()
  return { clock, commands, ran }
}
