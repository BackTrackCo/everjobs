export type Run = { kind: 'apply' | 'find'; label: string; total: number; keys: string[]; live: string[]; ended: number; over: boolean; task?: string; stages?: string[] }

declare module 'claude-code' {
  interface PluginState {
    everjobs: { runs: Record<string, Run> }
  }
}
