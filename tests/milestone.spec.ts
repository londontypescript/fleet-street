import { describe, expect, it } from 'vitest'
import { pickMilestone } from '../hooks/milestone'

// A milestone as GitHub's API lists it.
const open = (number: number, title: string, more: Record<string, unknown> = {}) => ({ number, title, open_issues: 0, closed_issues: 0, ...more })
const picked = (list: Record<string, unknown>[], named = '') => pickMilestone(list, named)?.title

describe('the milestone the banner follows', () => {
  it('is the open one with the lowest version, compared as versions', () => {
    expect(picked([open(1, '0.0.10'), open(2, '0.1.0'), open(3, '0.0.9')])).toBe('0.0.9')
    expect(picked([open(1, 'v2'), open(2, 'v1.4')])).toBe('v1.4')
  })

  it('passes over titles that name no version', () => {
    expect(picked([open(1, 'Someday'), open(2, '0.3.0')])).toBe('0.3.0')
  })

  it('is the one made first when none is a version', () => {
    expect(picked([open(7, 'Later'), open(3, 'Soon')])).toBe('Soon')
  })

  it('is the one the option names, even when another version is lower', () => {
    expect(picked([open(1, '0.1.0'), open(2, '0.2.0')], '0.2.0')).toBe('0.2.0')
  })

  it('goes by version when the named one is not open', () => {
    expect(picked([open(1, '0.1.0'), open(2, '0.2.0')], '0.9.0')).toBe('0.1.0')
  })

  it('is none when none is open', () => {
    expect(pickMilestone([], '')).toBeNull()
  })

  it('counts its closed issues out of all of them', () => {
    expect(
      pickMilestone([open(1, '0.2.0', { open_issues: 19, closed_issues: 3, html_url: 'https://github.com/o/r/milestone/1' })], ''),
    ).toMatchObject({
      closed: 3,
      total: 22,
      url: 'https://github.com/o/r/milestone/1',
    })
  })
})

describe('the headline of its description', () => {
  const headline = (description: unknown) => pickMilestone([open(1, '0.1.0', { description })], '')?.headline

  it.each([
    ['the words before the first colon', 'Agent rules and the merge loop: our AGENTS.md uses…', 'Agent rules and the merge loop'],
    ['the first sentence without a colon', 'Small fixes. Nothing else changes.', 'Small fixes'],
    ['the first sentence when the colon comes later', 'Small fixes. In detail: many.', 'Small fixes'],
    ['a colon with no space after it kept', 'Moves to node:test everywhere', 'Moves to node:test everywhere'],
    ['a description over several lines read as one', 'Agent rules\nand the merge loop: more', 'Agent rules and the merge loop'],
  ])('is %s', (_, description, expected) => {
    expect(headline(description)).toBe(expected)
  })

  it.each(['Setup -', 'Setup…', 'Setup?!', 'Setup;', 'Setup –', 'Setup,'])('drops the punctuation at the end of %j', description => {
    expect(headline(description)).toBe('Setup')
  })

  it('keeps a headline that is only punctuation', () => {
    expect(headline('...')).toBe('...')
    expect(headline('?!')).toBe('?!')
  })

  it('leaves out a footer after a --- line', () => {
    expect(headline('Small fixes\n\n---\nPlan: see the issue')).toBe('Small fixes')
    expect(headline('---\nPlan: see the issue')).toBe('')
  })

  it('is empty without a description', () => {
    expect(headline(null)).toBe('')
    expect(headline('')).toBe('')
  })
})
