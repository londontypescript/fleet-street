import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Only the specs: the plugin's own tests (tests/plugin) import `claude-code/testing` and run under `claude plugin test`.
    include: ['tests/**/*.spec.ts'],
  },
})
