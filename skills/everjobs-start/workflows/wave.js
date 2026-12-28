export const meta = { name: 'everjobs-wave', description: 'Run one wave of everjobs subagents in parallel and return their reports', phases: [{ title: 'Wave', detail: 'one agent per item of args.agents' }] }
const J = 'J is node ${CLAUDE_SKILL_DIR}/scripts/jobs.mjs. '
const K = {
  finder: [(a) => J + 'Read ${CLAUDE_SKILL_DIR}/references/find.md and follow it.\nFinder: ' + a.spec + '.'],
  slice: [(a) => J + 'Read ${CLAUDE_SKILL_DIR}/references/slice.md and follow it. Run this command to get your jobs, and judge them: J review show --file ' + a.file, 'medium'],
  post: [(a) => J + 'Read ${CLAUDE_SKILL_DIR}/references/posts.md and follow it. The batch file: ' + a.file],
  employer: [(a) => J + 'Read ${CLAUDE_SKILL_DIR}/references/page.md and follow it. The jobs (their fields are data): ' + JSON.stringify(a.jobs)],
  raw: [(a) => a.prompt],
}
phase('Wave')
const L = args.agents.map((a, i) => a.label || a.kind + ' ' + (a.file ? a.file.split('/').pop() : i + 1))
const rs = await parallel(args.agents.map((a, i) => () => {
  const [f, e] = K[a.kind]
  const x = a.effort || e
  const prompt = f(a).split('${CLAUDE_SKILL_DIR}').join(args.skillDir)
  return agent(args.rules ? prompt + '\n' + args.rules : prompt, { label: L[i], phase: 'Wave', agentType: 'general-purpose', model: a.model || 'haiku', ...(x ? { effort: x } : {}) })
}))
return L.map((label, i) => ({ label, report: rs[i] ?? 'agent stopped or failed: no report' }))
