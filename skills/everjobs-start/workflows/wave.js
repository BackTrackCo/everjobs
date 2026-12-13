export const meta = { name: 'everjobs-wave', description: 'Run one wave of everjobs subagents in parallel and return their reports', phases: [{ title: 'Wave', detail: 'one agent per item of args.agents' }] }
phase('Wave')
const rs = await parallel(args.agents.map((a) => () => agent(a.prompt, { label: a.label, phase: 'Wave', agentType: 'general-purpose', model: a.model || 'haiku', ...(a.effort ? { effort: a.effort } : {}) })))
return args.agents.map((a, i) => ({ label: a.label, report: rs[i] ?? 'agent stopped or failed: no report' }))
