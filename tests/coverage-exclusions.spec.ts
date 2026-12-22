import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { expect, it } from 'vitest'

// The gate leaves these files to `claude plugin validate` and `claude plugin test`, which the claude-plugin workflow
// runs on hooks/ and tests/plugin/ alone. A file excluded from the gate anywhere else would be checked by neither.
const root = join(import.meta.dirname, '..')
const { coverageExclusions } = JSON.parse(readFileSync(join(root, 'temple-bar.config.json'), 'utf8')) as { coverageExclusions: string[] }

it.each(coverageExclusions)('%s exists where the plugin workflow checks it', path => {
  expect(existsSync(join(root, path))).toBe(true)
  expect(posix.normalize(path)).toBe(path)
  expect(path).toMatch(/^(hooks|tests\/plugin)\//)
})
