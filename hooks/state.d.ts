export type Run = { label: string; total: number; live: string[]; ended: number; over: boolean; task?: string }

declare module 'claude-code' {
  interface PluginState {
    everjobs: {
      runs: Record<string, Run>
      batch: null | { jobs: { key: string; stage: string }[] }
    }
  }
}
