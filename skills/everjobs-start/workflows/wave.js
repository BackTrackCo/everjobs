export const meta = { name: 'everjobs-wave', description: 'Run one wave of everjobs subagents in parallel and return their reports', phases: [{ title: 'Wave', detail: 'one agent per item of args.agents' }] }
const J = 'J is node ${CLAUDE_SKILL_DIR}/scripts/jobs.mjs. '
const K = {
  slice: [(a) => J + 'Read ${CLAUDE_SKILL_DIR}/references/slice.md and follow it.\nSlice: ' + a.spec + '.'],
  check: [(a) => J + 'Read ${CLAUDE_SKILL_DIR}/references/review.md, then run J review show --file ' + a.file + ', read the whole file it names, mark each job and hand the result in with J ops.', 'medium'],
  post: [(a) => J + 'Read the post review batch ' + a.file + ', follow its gate, write one ingest file and run J ingest on it.'],
  layoff: [(a) => J + 'Item layoff_due, job key ' + a.key + ' (' + a.title + ' at ' + a.company + '). ' + "Layoff search for a job that entered the set of 8: one free `WebSearch` call (never a Tenjin tool) for a layoff or hiring freeze at the company in the last 3 months. Hand in one `layoff` op with `J ops`: {\"op\":\"layoff\",\"key\":\"<job key>\",\"warning\":\"<short text>\"} when you find one (at most 120 characters), {\"op\":\"layoff\",\"key\":\"<job key>\"} when you find none."],
  employer: [(a) => J + 'Item employer_page' + (a.reverify ? ' (re-verify)' : '') + ', job key ' + a.key + ' (' + a.title + ' at ' + a.company + ')' + (a.website ? ', website ' + a.website : '') + (a.careersUrl ? ', careers URL ' + a.careersUrl : '') + '. ' + "Passed review, no employer posting yet (or a re-verify: the item says so). Haiku: find and read the employer's own careers page; write {need:\"careers_page\", jobKey, careersUrl, status:\"fulfilled\", boardLinks, otherLinks, listings:[{title, url, city, remote}], signIn}; `J ingest <file>`. Code fetches nothing from the page."],
  raw: [(a) => a.prompt],
}
phase('Wave')
const L = args.agents.map((a, i) => a.label || a.kind + ' ' + (a.file ? a.file.split('/').pop() : i + 1))
const rs = await parallel(args.agents.map((a, i) => () => {
  const [f, e] = K[a.kind]
  const x = a.effort || e
  return agent(f(a).split('${CLAUDE_SKILL_DIR}').join(args.skillDir), { label: L[i], phase: 'Wave', agentType: 'general-purpose', model: a.model || 'haiku', ...(x ? { effort: x } : {}) })
}))
return L.map((label, i) => ({ label, report: rs[i] ?? 'agent stopped or failed: no report' }))
