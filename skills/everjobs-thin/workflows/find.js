export const meta = { name: 'everjobs-find', description: 'Find jobs, read them, and look for a page to apply on', phases: [{ title: 'Find' }] }
// args: { skillDir, agents: [{ kind: 'finder', task } | { kind: 'slice' | 'posts' | 'pages', file }], words?: string for every helper }
const dir = args.skillDir
const J = `J is node ${dir}/scripts/j.mjs, written out in full.${args.words ? ` The person said: "${args.words}".` : ''}\n`
// For every helper, the same as in apply.js.
const rules = `\nEach J call is one plain command. Write no script and no wrapper. When Claude Code's permission check refuses something, do not do it again and do not reach it in another form. Leave that part, say "refused" and the reason in your reply, and go on with the rest.`
const guide = (name) => `Read ${dir}/references/${name} and follow it for this work only.\n`
// The first line says what the helper is asked to do.
const kinds = {
  finder: (a) => `Your task: find job postings for the person with one search, and store them. The search: ${a.task}\n${guide('find.md')}`,
  slice: (a) => `Your task: read the job postings of one file for the person and score how well each fits. Do both steps: first J read --file ${a.file}, then hand in a score for every job of it with J score.\n${guide('slice.md')}`,
  posts: (a) => `Your task: read the hiring posts of one file and hand in the openings in them. The file: ${a.file}\n${guide('posts.md')}`,
  pages: (a) => `Your task: for each job of one file, find the employer's page where a person can apply. The file: ${a.file}\n${guide('page.md')}`,
}
const label = (a, i) => a.label || `${a.kind} ${a.file ? a.file.split('/').pop() : i + 1}`
const replies = await parallel(args.agents.map((a, i) => () => agent(J + kinds[a.kind](a) + rules, { label: label(a, i), phase: 'Find', agentType: 'general-purpose', model: 'haiku', ...(a.kind === 'slice' ? { effort: 'medium' } : {}) })))
return args.agents.map((a, i) => ({ label: label(a, i), reply: replies[i] ?? 'nothing came back' }))
