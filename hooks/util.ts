// What the modules that parse a command's output read of it: the part of Claude Code's own ProcessRunResult they
// need, declared here so that they (and their tests) don't need its types.
export type RunResult = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean }

export const ok = (r: RunResult | null): r is RunResult => r !== null && r.exitCode === 0
export type Git = (...args: string[]) => Promise<RunResult | null>

// A field of an answer from gh as text, empty when it's missing. The fields read with it hold text, numbers or flags.
export const text = (value: unknown) => {
  const field = (value ?? '') as string | number | boolean
  return String(field)
}
