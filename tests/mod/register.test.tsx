// Run with `claude plugin test .`: node --test does not take this file.
import { expect, test } from 'claude-code/testing'

const SCRIPT = (name: string) => `export const meta = { name: '${name}', description: 'x' }`
const row = (id: string, more = {}) =>
  ({ plugin: 'everjobs', surface: 'terminal', component: 'ToolUse', requestId: id, props: { tool_use_id: id, tool: 'Workflow', input: {}, isRunning: false, isErrored: false, isInterrupted: false, ...more } }) as const
const band = (surface: 'terminal' | 'desktop') =>
  ({ plugin: 'everjobs', surface, component: 'AbovePrompt', requestId: 'above', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} } }) as const

// The engine under the mod: a workflow launches, each helper gets an id, a shell command runs, and `progress.mjs` answers `record`.
function world(on: any) {
  const record = { batch: false, jobs: [] as { key: string; stage: string }[], reads: 0, broken: false }
  let helpers = 0
  on('tool.call', (_: unknown, e: any) => (e.tool === 'Bash' ? { result: { stdout: '' } } : (e.script || '').includes('broken') ? { result: { error: 'syntax' } } : { result: { status: 'async_launched', taskId: 'task7' } }))
  on('agent.spawn', () => ({ model: 'm', agentId: `h${++helpers}` }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }))
  on('process.run', (_: unknown, e: any) => {
    if (record.broken) return { deny: 'no node' }
    expect(e.argv[1].endsWith('/skills/everjobs-start/scripts/progress.mjs')).toBe(true)
    record.reads++
    return { value: { exitCode: 0, stderr: '', stdout: JSON.stringify({ batch: record.batch, jobs: record.batch ? record.jobs : [] }) } }
  })
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return record
}
const bash = ($: any, command: string, id = 'b') => $.tool.call({ tool: 'Bash', tool_use_id: id, command })
const J = 'node /x/skills/everjobs-start/scripts/jobs.mjs'
const workflow = ($: any, id: string, more: object) => $.tool.call({ tool: 'Workflow', tool_use_id: id, ...more })
const wave = (...kinds: string[]) => ({ script: SCRIPT('everjobs-wave'), args: { agents: kinds.map((kind) => ({ kind })) } })
const spawn = ($: any, id: string) => $.agent.spawn({ tool_use_id: id, prompt: 'p', description: 'd', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'm', background: true, fork: false, workflow: { runId: 'wf_1', agentIndex: 1 } })
const end = ($: any, agentId?: string) => $.turn.complete({ turnId: 't', agentId, answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
// What the bar says: its figure, and the share of its track that is filled (the engine draws it as two Boxes).
const bar = async ($: any, what: any) => {
  const ui = await $.ui.mount(what)
  const fill = (await ui.findAll({ type: 'Box' })).map((b: any) => b.props.width).filter((w: any) => w !== '100%' && w !== undefined)
  const figure = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).find((t: string) => /^· \d+ of \d+$/.test(t))
  await ui.unmount()
  return figure && { figure: figure.match(/\d+/g).map(Number), filled: fill[0] }
}
const text = async ($: any, what: any) => {
  const ui = await $.ui.mount(what)
  const all = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join(' | ')
  await ui.unmount()
  return all
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the bar on ${surface} counts the forms that are no longer open, out of the jobs of the batch`, async ($, on) => {
    const record = world(on)
    record.batch = true
    record.jobs = []
    await bash($, `${J} batch open`)
    expect(await bar($, band(surface))).toBeUndefined() // no job, no bar
    record.jobs = ['open', 'open', 'open', 'open'].map((stage, i) => ({ key: `${i}`, stage }))
    await bash($, `${J} apply next --all`)
    expect(await bar($, band(surface))).toEqual({ figure: [0, 4], filled: '0%' })
    record.jobs = ['sent', 'question', 'stopped', 'open'].map((stage, i) => ({ key: `${i}`, stage }))
    await bash($, `${J} may-submit s h`)
    expect(await bar($, band(surface))).toEqual({ figure: [3, 4], filled: '75%' })
    record.broken = true
    await bash($, `${J} report`)
    expect(await bar($, band(surface))).toBeUndefined() // no answer, no bar
  })
  test(`a batch of forms on ${surface}: one line above the prompt says what went out and what waits, and goes with the batch`, async ($, on) => {
    const record = world(on)
    await bash($, 'ls')
    await bash($, `${J} report`)
    expect(record.reads).toBe(0) // nothing is read before a batch opens
    record.batch = true
    await bash($, `${J} batch open`)
    expect(await text($, band(surface))).toBe('engine')
    record.jobs = [{ key: 'a', stage: 'open' }, { key: 'b', stage: 'question' }]
    await bash($, `${J} apply next --all`)
    expect(await text($, band(surface))).toContain('EverVerb, waiting for you: 1 with a question')
    record.jobs = [{ key: 'a', stage: 'sent' }, { key: 'b', stage: 'question' }, { key: 'c', stage: 'submit' }, { key: 'd', stage: 'approve' }]
    await bash($, `${J} may-submit s h`) // a helper's call moves the line too
    expect(await text($, band(surface))).toContain('EverVerb: 1 sent. Waiting for you: 1 to approve, 1 with a question, 1 to submit')
    record.jobs = [{ key: 'a', stage: 'sent' }, { key: 'b', stage: 'stopped' }, { key: 'c', stage: 'unknown' }]
    await bash($, `${J} stop b --kind login`)
    expect(await text($, band(surface))).toContain('EverVerb: 1 sent, 1 stopped, 1 may or may not have gone out')
    record.batch = false
    await bash($, `${J} batch close`)
    expect(await text($, band(surface))).toBe('engine')
    const reads = record.reads
    await bash($, `${J} report`)
    expect(record.reads).toBe(reads)
  })
}
test('a search row has its title while it runs and says at the end how it went; no other row is drawn', async ($, on) => {
  world(on)
  await workflow($, 's', wave('finder', 'finder'))
  await spawn($, 's')
  await end($, 'h1')
  expect(await text($, row('s'))).toBe('EverVerb | Looking for jobs')
  await $.prompt.submit({ text: '<task-notification><task-id>task7</task-id></task-notification>', wait: false, origin: { kind: 'task-notification' } })
  expect(await text($, row('s'))).toBe('EverVerb | Looking for jobs: 1 of 2 searches done') // a count only when not all finished
  expect(await text($, row('s', { isExpanded: true }))).toBe('engine')
})
test('a later wave from its saved script file is a row too, and a turn that ends with no helper at work closes it', async ($, on) => {
  world(on)
  await workflow($, 'p', { scriptPath: '/s/workflows/scripts/everjobs-wave-wf_1-a.js', args: JSON.stringify({ agents: [{ kind: 'slice' }] }) })
  await spawn($, 'p')
  await end($)
  expect(await text($, row('p'))).toBe('EverVerb | Reading what was found') // its helper is still at work
  await end($, 'h1')
  await end($)
  expect(await text($, row('p'))).toBe('EverVerb | Reading what was found: done') // the host has the count
})
test('contacts, another workflow and a failed one keep the plain row', async ($, on) => {
  world(on)
  await workflow($, 'r', wave('raw'))
  await workflow($, 'x', { script: SCRIPT('review'), args: { agents: [] } })
  await workflow($, 'y', { script: `${SCRIPT('everjobs-wave')} // broken`, args: { agents: [{ kind: 'finder' }] } })
  for (const id of ['r', 'x', 'y']) expect(await text($, row(id))).toBe('engine')
})
test('when the record cannot be read there is no line', async ($, on) => {
  const record = world(on)
  record.broken = true
  await bash($, `${J} batch open`)
  expect(await text($, band('terminal'))).toBe('engine')
})
