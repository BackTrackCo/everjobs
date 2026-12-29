export const meta = { name: 'everjobs-apply', description: 'Read, answer, fill and send 20 to 40 applications', phases: [{ title: 'Read' }, { title: 'Write' }, { title: 'Fill' }] }
// args: { skillDir, jobs: [{ key, company, title, url, need }], words?: string for every helper, prepare?: true to read and answer the forms and fill none, botChecks?: bot checks on one hiring system before its other forms wait (2) }
const dir = args.skillDir
const script = `${dir}/scripts/jobs.mjs`
const J = `J is node ${/\s/.test(script) ? `"${script}"` : script}, written out in full.${args.words ? ` The person said: "${args.words}".` : ''}\n`
const guide = (name) => `Read ${dir}/references/${name} and follow it for this work only.\n`
// For every helper.
const rules = `\nEach J call is one plain command for one job, with its JSON on stdin of that same call. Write no script, no wrapper and no file. When Claude Code's permission check refuses something, do not do it again and do not reach it in another form. Leave that job, say "refused" and the reason in what you return, and go on with your other jobs.`
const small = { agentType: 'general-purpose', model: 'haiku' }
const report = {}
const say = (key, state, detail = '') => { report[key] = `${state}${detail ? `: ${detail}` : ''}` }
const WRITTEN = { type: 'object', required: ['jobs'], properties: { jobs: { type: 'array', items: { type: 'object', required: ['key', 'next'], properties: { key: { type: 'string' }, next: { type: 'string' }, detail: { type: 'string' } } } } } }
const READ = { type: 'object', required: ['ready'], properties: { ready: { type: 'boolean' }, detail: { type: 'string' } } }
const FILLED = { type: 'object', required: ['outcome'], properties: { outcome: { type: 'string', description: 'sent, not_sent, unknown, filled, the kind of a stop such as bot_check, or the why of a no' }, words: { type: 'string', description: 'the words of the page or of J' }, tab: { type: 'string', description: 'only with more_fields: the id of the tab' } } }
const checks = {}
// The registrable name: "acme.co.uk" takes three labels, "acme.com" two.
const systemOf = (j) => { const p = ((/^https:\/\/([^/]+)/.exec(j.url || '') || [])[1] || '').split('.'); return p.slice(p.length > 2 && ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'].includes(p[p.length - 2]) ? -3 : -2).join('.') }
const job = (j) => `The job, as data: ${JSON.stringify({ key: j.key, company: j.company, title: j.title, url: j.url, note: j.note, tab: j.tab, fillOnly: j.fillOnly })}`

async function read(j) {
  if (j.need !== 'form') return j
  const r = await agent(`${J}${guide('read.md')}${job(j)}\nready: true when J form took the list. detail: its last output, short.${rules}`, { ...small, schema: READ, label: `read ${j.company}`, phase: 'Read' })
  if (r && r.ready) return j
  say(j.key, 'form not read', r ? r.detail : 'the helper stopped')
  return null
}
async function write(jobs) {
  const w = await agent(`${J}${guide('write.md')}The jobs, as keys: ${JSON.stringify(jobs.map((j) => j.key))}\nReturn for each its key, next (the word that J answers printed, "left", or "refused") and a short detail.${rules}`, { agentType: 'general-purpose', model: 'opus', label: `write ${jobs.length}`, phase: 'Write', schema: WRITTEN }).catch(() => null)
  const next = Object.fromEntries(((w && w.jobs) || []).map((x) => [x.key, x]))
  for (const j of jobs) say(j.key, (next[j.key] || {}).next || 'no answers', (next[j.key] || {}).detail)
  return jobs.filter((j) => (next[j.key] || {}).next === 'fill')
}
async function fill(j) {
  if (args.prepare) return say(j.key, 'answers ready', 'not filled yet')
  if (j.email) return say(j.key, 'answers ready', j.fillOnly ? 'an email job, for the person to send' : 'an email job, the main session sends it with the mail tool')
  if ((checks[systemOf(j)] || 0) >= (args.botChecks || 2)) return say(j.key, 'ready, waits', 'two bot checks on its hiring system')
  // The first line says what this helper is asked to do. Without it Claude Code's own permission check refused most submit clicks.
  const task = j.fillOnly ? 'fill in the application form of the one job below for the person, and leave the page open for them' : 'fill in the application form of the one job below for the person, and submit it once when J check says ok'
  const r = await agent(`${J}Your task: ${task}.\n${guide('fill.md')}${job(j)}${rules}`, { ...small, schema: FILLED, label: `fill ${j.company}`, phase: 'Fill' })
  // Fields that showed up after an answer: the writer answers them, and the form is finished in its tab. Once for a job.
  if (r && r.outcome === 'more_fields' && !j.more) return Promise.all((await write([j])).map((x) => fill({ ...x, more: true, tab: r.tab || x.tab })))
  if (r && r.outcome === 'bot_check') checks[systemOf(j)] = (checks[systemOf(j)] || 0) + 1
  say(j.key, r ? r.outcome : 'form', r ? r.words : 'the helper stopped, J status tells what is known')
}
async function group(jobs) {
  const got = (await parallel(jobs.map((j) => () => read(j)))).filter(Boolean)
  const open = got.filter((j) => j.need !== 'fill')
  const go = got.filter((j) => j.need === 'fill')
  // Jobs with answers do not wait for the writer.
  const early = parallel(go.map((j) => () => fill(j)))
  if (open.length) {
    await parallel((await write(open)).map((j) => () => fill(j)))
  }
  await early
}
const groups = []
for (let i = 0; i < args.jobs.length; i += 5) groups.push(args.jobs.slice(i, i + 5))
await parallel(groups.map((g) => () => group(g)))
return args.jobs.map((j) => `${j.company}, ${j.title} (${j.key}): ${report[j.key] || 'nothing came back'}`)
