import { expect, test } from 'claude-code/testing'

import { ago, barsOf, drawFrom, mountBanner, rowsOf } from './drawing'
import { startSession } from './session'

const typed = (command: string) => ({
  command,
  args: '',
  origin: { kind: 'composer' } as const,
  presentation: { isFullscreen: false, columns: 200 },
})

test('the plugin loads and answers its commands', async ($, on) => {
  const { commands } = await startSession($, on)
  expect(commands).toEqual(['reset-timer', 'toggle-sessions'])
  expect((await $.command.run(typed('reset-timer'))).text).toBe('Session timer restarted.')
  expect((await $.command.run(typed('toggle-sessions'))).text).toBe('Recent sessions shown.')
  expect((await $.command.run(typed('toggle-sessions'))).text).toBe('Recent sessions hidden.')
})

test('/reset-timer takes the time the banner shows back to nothing', async ($, on) => {
  await startSession($, on, { 'timer:session-1': Date.now() - 26 * 60_000 })
  const ui = await mountBanner($, 'terminal', 200)
  const time = async () => /time (.+)$/.exec(rowsOf(await ui.drawn())[2] ?? '')?.[1]
  expect(await time()).toBe('26m')
  await $.command.run(typed('reset-timer'))
  expect(await time()).toBe('0m')
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the banner shows what the session gathered, on the ${surface}`, async ($, on) => {
    const { clock } = await startSession($, on)
    await $.tool.call({ tool: 'Bash', command: 'pnpm dev', description: 'Serve the site', run_in_background: true })
    await clock.settle()

    const ui = await mountBanner($, surface, 200)
    const [top, usage, status, ...lists] = rowsOf(await ui.drawn())
    expect(top).toBe('londontypescript/ fleet-street ms 0.2.0 BAR 3/22 A fresh start')
    expect(usage).toBe('5h BAR 42% │ week BAR 91% │ ctx 310k/1.0M 31% │ cache ○ cold')
    expect(status).toMatch(/^⎇ topic 2 files \+7 −1 \w{3} \d+ \w{3} \d\d:\d\d time 0m$/)
    expect(lists).toEqual(['ag Write the specs ● <1m', 'bg Serve the site <1m', 'wt feat/other', 'pr #31 Add the tests ✓ 1/1'])
    await ui.unmount()
  })
}

test('a quiet session shows only its usage and time', async ($, on) => {
  drawFrom(on, { timerStart: ago(26) })
  const ui = await mountBanner($, 'terminal', 200)
  expect(rowsOf(await ui.drawn())).toEqual(['limits: waiting for first reply │ cache ○ cold', 'Sat 2 Jan 18:42 time 26m'])
  await ui.unmount()
})

test('a usage bar fills by its percentage, in its colour, the rest grey', async ($, on) => {
  drawFrom(on, {
    limits: [
      { kind: 'five_hour', percentUsed: 42 },
      { kind: 'seven_day', percentUsed: 91 },
    ],
  })
  const ui = await mountBanner($, 'terminal', 200)
  expect(barsOf(await ui.drawn())).toEqual([
    [
      [3, 'green'],
      [3, 'gray'],
    ],
    [
      [5, 'red'],
      [1, 'gray'],
    ],
  ])
  await ui.unmount()
})

// The session holds 310k tokens, 31% of its window.
for (const [color, options] of [
  ['yellow', {}],
  ['red', { contextHandoverTokens: 310_000 }],
  ['green', { contextWarnTokens: 310_001 }],
] as const) {
  test(`the context is ${color} by the sizes the options set`, { options }, async ($, on) => {
    await startSession($, on)
    const ui = await mountBanner($, 'terminal', 200)
    expect((await ui.find({ type: 'Text', text: '310k/1.0M' }))?.props.color).toBe(color)
    await ui.unmount()
  })
}

test("clicking a pull request's title opens it on GitHub", async ($, on) => {
  const { ran } = await startSession($, on)
  const ui = await mountBanner($, 'terminal', 200)
  const title = await ui.find({ type: 'Button', text: /#31/ })
  await ui.press({ key: String(title?.key) })
  expect(ran).toContain('open https://github.com/londontypescript/fleet-street/pull/31')
  await ui.unmount()
})
