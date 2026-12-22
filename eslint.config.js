import { URL, fileURLToPath } from 'node:url'
import js from '@eslint/js'
import { defineConfig, includeIgnoreFile } from 'eslint/config'
import tseslint from 'typescript-eslint'
import templeBar from './temple-bar.config.json' with { type: 'json' }

// The files that need Claude Code's own types, which it generates on each machine and a clean checkout doesn't have:
// the ones temple-bar.config.json leaves out of the type-check coverage.
const hostFiles = templeBar.coverageExclusions

export default defineConfig(
  includeIgnoreFile(fileURLToPath(new URL('.gitignore', import.meta.url))),
  js.configs.recommended,
  {
    // Type-aware rules need every one of these files in tsconfig.json's include.
    files: ['**/*.ts'],
    ignores: hostFiles,
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  },
  {
    // Without their types the type-aware rules would report every value as `any`; `claude plugin validate` checks them.
    files: hostFiles,
    extends: [tseslint.configs.recommended],
  },
)
