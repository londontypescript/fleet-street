import type { ProcessRunResult } from 'claude-code'

export const ok = (r: ProcessRunResult | null): r is ProcessRunResult => r !== null && r.exitCode === 0
export type Git = (...args: string[]) => Promise<ProcessRunResult | null>
