/** One usage window as the bar draws it: percent used and when it resets. */
export type MasterBarWindow = { percent: number; resetsAt?: number }

/** The figures the bar draws, copied from Claude Code's own usage readings. */
export type MasterBarSnapshot = {
  context: { percent?: number; tokens?: number; window: number }
  fiveHour: MasterBarWindow | null
  sevenDay: MasterBarWindow | null
  cache: { isWarm: boolean; expiresAt?: number; ttl: '5m' | '1h' } | null
}

/** Where the Master prompt button stands. */
export type MasterBarRewrite =
  | { phase: 'idle' }
  | { phase: 'busy' }
  | { phase: 'done'; previous: string }

declare module 'claude-code' {
  interface PluginState {
    'master-bar': {
      snapshot: MasterBarSnapshot | null
      now: number
      rewrite: MasterBarRewrite
    }
  }
}
