# Conventions

This project's stack conventions: the framework and libraries it uses, and
the patterns to follow with them. Every agent reads this file before writing
code, whatever tool it runs in.

Add a convention when the user settles one, in a line or two, with the
reason where it isn't obvious. Keep rules about how work is done in
AGENTS.md; this file is about the code.

The gate fails a `lint` script that runs ESLint, oxlint or Biome without its
deny-warnings flag (`--max-warnings 0`, `--deny-warnings`,
`--error-on-warnings`); any other linter or language (clippy, go vet, turbo,
nx) is this project's own to make fail on warnings.

The gate fails a test file (`.test` and `.spec` files, and anything under
`__tests__/`, `testing/` or `e2e/`) that deletes markup tags with a regular
expression, or builds a `RegExp` from a value it can't prove is fixed text, a
regex or text wrapped in `RegExp.escape`. To check rendered markup, query by
role and name for an accessible name, parse the markup for its text, and
compare fixed markup with its exact output. A test file it can't read, Vue,
Svelte, Astro or MDX included, fails too: keep such components outside the
test folders.

None yet.
