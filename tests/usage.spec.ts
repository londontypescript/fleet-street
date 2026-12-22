import { describe, expect, it } from 'vitest'
import { contextColor, filledCells, levelColor } from '../hooks/usage'

describe('a usage percentage', () => {
  it.each([
    [0, 'green'],
    [69.9, 'green'],
    [70, 'yellow'],
    [89.9, 'yellow'],
    [90, 'red'],
    [100, 'red'],
  ])('of %s is %s', (percent, color) => {
    expect(levelColor(percent)).toBe(color)
  })

  it('never draws more than the whole bar', () => {
    expect(filledCells(0)).toBe(0)
    expect(filledCells(50)).toBe(3)
    expect(filledCells(130)).toBe(filledCells(100))
  })
})

describe('the context, warned at 300k tokens and handed over at 450k', () => {
  const color = (percent: number, tokens: number) => contextColor(percent, tokens, 300_000, 450_000)

  it.each([
    [69, 299_999, 'green'],
    [70, 0, 'yellow'],
    [0, 300_000, 'yellow'],
    [89, 449_999, 'yellow'],
    [90, 0, 'red'],
    [0, 450_000, 'red'],
  ])('at %s percent and %s tokens is %s', (percent, tokens, expected) => {
    expect(color(percent, tokens)).toBe(expected)
  })

  it('goes by whichever comes first', () => {
    expect(color(90, 300_000)).toBe('red')
    expect(color(70, 450_000)).toBe('red')
  })

  it('follows the sizes the options set', () => {
    expect(contextColor(10, 100_000, 100_000, 200_000)).toBe('yellow')
    expect(contextColor(10, 200_000, 100_000, 200_000)).toBe('red')
  })
})
