import { describe, expect, it } from 'vitest'
import { jobChecks, pickRuns, summariseChecks, withRunResult } from '../hooks/checks'

// A finished check run, as a PR's statusCheckRollup lists it.
const check = (name: string, conclusion: string, more: Record<string, unknown> = {}) => ({
  __typename: 'CheckRun',
  workflowName: 'ci',
  name,
  status: 'COMPLETED',
  conclusion,
  startedAt: '2026-12-20T10:00:00Z',
  completedAt: '2026-12-20T10:05:00Z',
  ...more,
})
const runningCheck = (name: string) => check(name, '', { status: 'IN_PROGRESS', completedAt: '0001-01-01T00:00:00Z' })

describe("a pull request's checks", () => {
  it('pass when every one did, skipped and neutral ones included', () => {
    expect(summariseChecks([check('test', 'SUCCESS'), check('docs', 'SKIPPED'), check('lint', 'NEUTRAL')])).toMatchObject({
      state: 'pass',
      passed: 3,
      total: 3,
    })
  })

  it('are running while any is', () => {
    expect(summariseChecks([check('test', 'SUCCESS'), runningCheck('lint')])).toMatchObject({ state: 'running', running: true, passed: 1, total: 2 })
  })

  it('fail as soon as one does, whatever still runs, and name it', () => {
    expect(summariseChecks([check('windows', 'FAILURE'), runningCheck('lint'), check('test', 'SUCCESS')])).toMatchObject({
      state: 'fail',
      running: true,
      passed: 1,
      total: 3,
      failed: ['windows'],
    })
  })

  it.each(['TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'])('count %s as a failure', conclusion => {
    expect(summariseChecks([check('test', conclusion)])?.state).toBe('fail')
  })

  it('read the older commit statuses beside check runs', () => {
    const status = (context: string, state: string) => ({ __typename: 'StatusContext', context, state })
    expect(summariseChecks([status('deploy', 'SUCCESS'), status('preview', 'PENDING')])).toMatchObject({ state: 'running', passed: 1, total: 2 })
    expect(summariseChecks([status('deploy', 'ERROR')])).toMatchObject({ state: 'fail', failed: ['deploy'] })
  })

  it('go by the latest run of a check, in whatever order they come', () => {
    const cancelled = check('test', 'CANCELLED')
    const again = check('test', 'SUCCESS', { startedAt: '2026-12-20T11:00:00Z' })
    expect(summariseChecks([cancelled, again])).toMatchObject({ state: 'pass', total: 1 })
    expect(summariseChecks([again, cancelled])).toMatchObject({ state: 'pass', total: 1 })
  })

  it('take a queued rerun as the latest', () => {
    const queued = check('test', '', { status: 'QUEUED', startedAt: '0001-01-01T00:00:00Z', completedAt: '0001-01-01T00:00:00Z' })
    expect(summariseChecks([queued, check('test', 'FAILURE')])).toMatchObject({ state: 'running', total: 1 })
  })

  it('keep checks of the same name in different workflows apart', () => {
    expect(summariseChecks([check('test', 'SUCCESS'), check('test', 'FAILURE', { workflowName: 'nightly' })])).toMatchObject({ passed: 1, total: 2 })
  })

  it('wait for the required ones not reported yet, counting them in the total', () => {
    expect(summariseChecks([check('test', 'SUCCESS')], ['test', 'gate', 'title'])).toMatchObject({
      state: 'waiting',
      passed: 1,
      total: 3,
      missing: 2,
    })
    expect(summariseChecks([], ['gate'])).toMatchObject({ state: 'waiting', passed: 0, total: 1 })
  })

  it('show a failure or a running check over the ones still to report', () => {
    expect(summariseChecks([check('test', 'FAILURE')], ['gate'])?.state).toBe('fail')
    expect(summariseChecks([runningCheck('test')], ['gate'])?.state).toBe('running')
  })

  it('are unknown for a result GitHub has not had before', () => {
    expect(summariseChecks([check('test', 'SUCCESS'), check('lint', 'PUZZLED')])).toMatchObject({ state: 'unknown', passed: 1, total: 2 })
  })

  it('are none when none was reported or is required', () => {
    expect(summariseChecks([])).toBeNull()
    expect(summariseChecks(undefined)).toBeNull()
  })
})

describe("a workflow run's jobs", () => {
  const job = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion, startedAt: '2026-12-20T10:00:00Z' })

  it('count as checks do', () => {
    expect(jobChecks([job('build', 'success'), job('publish', 'failure')])).toMatchObject({ state: 'fail', passed: 1, total: 2, failed: ['publish'] })
    expect(jobChecks(undefined)).toBeNull()
  })

  it("give way to the run's own failure", () => {
    const passed = jobChecks([job('build', 'success')])
    expect(withRunResult(passed, 'completed', 'cancelled')).toMatchObject({ state: 'fail', passed: 1, total: 1 })
    expect(withRunResult(null, 'completed', 'startup_failure')).toMatchObject({ state: 'fail', total: 0 })
    expect(withRunResult(passed, 'completed', 'success')).toEqual(passed)
  })
})

describe('the runs on the ci row', () => {
  const NOW = Date.parse('2026-12-20T12:00:00Z')
  const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
  const run = (workflow: number, more: Record<string, unknown> = {}) => ({
    databaseId: workflow * 100,
    workflowDatabaseId: workflow,
    event: 'push',
    status: 'in_progress',
    conclusion: '',
    updatedAt: minutesAgo(1),
    ...more,
  })
  const picked = (list: Record<string, unknown>[]) => pickRuns(list, NOW).map(r => r.databaseId)

  it.each(['push', 'workflow_dispatch', 'release', 'schedule'])('take a %s run', event => {
    expect(picked([run(1, { event })])).toEqual([100])
  })

  it.each(['pull_request', 'dynamic', 'issues'])('leave out a %s run', event => {
    expect(picked([run(1, { event })])).toEqual([])
  })

  it('take only the latest of each workflow', () => {
    expect(picked([run(1, { databaseId: 2 }), run(1, { databaseId: 1 }), run(2)])).toEqual([2, 200])
  })

  it('show no older result in place of a skipped run', () => {
    expect(picked([run(1, { status: 'completed', conclusion: 'skipped' }), run(1, { databaseId: 1 })])).toEqual([])
  })

  it('keep a finished run for ten minutes', () => {
    const finished = (minutes: number) => run(1, { status: 'completed', conclusion: 'success', updatedAt: minutesAgo(minutes) })
    expect(picked([finished(9)])).toEqual([100])
    expect(picked([finished(10)])).toEqual([])
  })

  it('are at most three', () => {
    expect(picked([run(1), run(2), run(3), run(4)])).toEqual([100, 200, 300])
  })
})
