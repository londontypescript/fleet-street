import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// `claude plugin validate` can't follow an atom from one file to another, so each module makes the ones it uses itself.
// Two copies that start from different values would show whichever module read first, so every copy has to match.
const hooks = join(import.meta.dirname, '../hooks')

type Copy = { file: string; key: string; initial: string }

const copiesIn = (file: string): Copy[] => {
  const source = ts.createSourceFile(file, readFileSync(join(hooks, file), 'utf8'), ts.ScriptTarget.Latest, true)
  const found: Copy[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText() === 'atom') {
      const [ref, initial] = node.arguments
      const key = ref && /key: '(\w+)'/.exec(ref.getText())?.[1]
      if (!key || !initial) throw new Error(`${file}: an atom this check can't read: ${node.getText()}`)
      found.push({ file, key, initial: initial.getText() })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('the copies of an atom', () => {
  const copies = readdirSync(hooks)
    .filter(file => /\.tsx?$/.test(file))
    .flatMap(copiesIn)
  const keys = [...new Set(copies.map(copy => copy.key))]

  it.each(keys)('of %s start from the same value of the same type', key => {
    const [first, ...others] = copies.filter(copy => copy.key === key)
    for (const other of others) expect(other, `${other.file} against ${String(first?.file)}`).toMatchObject({ initial: first?.initial })
  })

  it('are found', () => {
    expect(copies.length).toBeGreaterThan(keys.length)
  })
})
