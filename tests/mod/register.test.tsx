// Run with `claude plugin test .`: node --test does not take this file.
import { expect, test } from 'claude-code/testing'

const SCRIPT = (name: string) => `export const meta = { name: '${name}', description: 'x' }`
const row = (id: string, surface: 'terminal' | 'desktop', more = {}) =>
  ({ plugin: 'everjobs', surface, component: 'ToolUse', requestId: id, props: { tool_use_id: id, tool: 'Workflow', input: {}, isRunning: false, isErrored: false, isInterrupted: false, ...more } }) as const
const band = (surface: 'terminal' | 'desktop') =>
  ({ plugin: 'everjobs', surface, component: 'AbovePrompt', requestId: 'above', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} } }) as const

// The engine under the mod: a workflow launches, each helper gets an id, and `J list --keys` answers `record.stages`.
function world(on: any) {
  const record = { stages: {} as Record<string, string>, reads: [] as string[][], broken: false, hold: undefined as undefined | (() => Promise<void>) }
  let helpers = 0
  on('tool.call', (_: unknown, e: any) => (e.script.includes('broken') ? { result: { error: 'syntax' } } : { result: { status: 'async_launched', taskId: 'task7' } }))
  on('agent.spawn', () => ({ model: 'm', agentId: `h${++helpers}` }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }))
  on('process.run', async (_: unknown, e: any) => {
    await record.hold?.()
    if (record.broken) return { deny: 'no node' }
    const keys = e.argv.slice(e.argv.indexOf('--keys') + 1)
    record.reads.push(keys)
    return { value: { exitCode: 0, stderr: '', stdout: JSON.stringify({ ok: true, jobs: keys.map((key: string) => ({ key, stage: record.stages[key] || 'can go' })) }) } }
  })
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return record
}
const workflow = ($: any, id: string, name: string, args: unknown) => $.tool.call({ tool: 'Workflow', tool_use_id: id, script: SCRIPT(name), args })
const spawn = ($: any, id: string) => $.agent.spawn({ tool_use_id: id, prompt: 'p', description: 'd', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'm', background: true, fork: false, workflow: { runId: 'wf_1', agentIndex: 1 } })
const end = ($: any, agentId?: string) => $.turn.complete({ turnId: 't', agentId, answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
const text = async ($: any, what: any) => {
  const ui = await $.ui.mount(what)
  const all = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join(' | ')
  await ui.unmount()
  return all
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a batch of forms on ${surface}: the row counts, what waits is above the prompt, and the result stays`, async ($, on) => {
    const record = world(on)
    await workflow($, 'w', 'everjobs-apply', { jobs: [{ key: 'a' }, { key: 'b,c' }, { key: 'd' }] })
    const bar = (cells: string) => (surface === 'terminal' ? `  ${cells} ` : '')
    expect(await text($, row('w', surface))).toContain(`EverVerb | 3 applications${bar('▱▱▱▱▱▱▱▱▱▱')} 0 of 3, 0 sent`)
    expect(await text($, band(surface))).toBe('engine')
    await spawn($, 'w')
    await spawn($, 'w')
    record.stages = { a: 'sent', 'b,c': 'needs_yes', d: 'question' }
    await end($, 'h1')
    expect(await text($, row('w', surface))).toContain(`EverVerb | 3 applications${bar('▰▰▰▰▰▰▰▰▰▰')} 3 of 3, 1 sent`)
    expect(await text($, band(surface))).toContain('EverVerb, waiting for you: 1 to approve, 1 with a question')
    await end($)
    expect(await text($, band(surface))).toMatch(/waiting for you/) // a helper is still at work
    record.stages = { a: 'sent', 'b,c': 'sent', d: 'stopped' }
    await end($, 'h2')
    await end($)
    expect(await text($, row('w', surface))).toBe('EverVerb | 3 applications: 2 sent, 1 stopped')
    expect(await text($, band(surface))).toBe('engine')
    expect(record.reads.every((k) => k.join('/') === 'a/b,c/d')).toBe(true)
    expect(await text($, row('w', surface, { isExpanded: true }))).toBe('engine')
  })
}
test('a search counts its helpers, the notice of its end closes it, and it reads no record', async ($, on) => {
  const record = world(on)
  await workflow($, 's', 'everjobs-find', { agents: [{ kind: 'finder' }, { kind: 'finder' }] })
  await spawn($, 's')
  await end($, 'h1')
  expect(await text($, row('s', 'terminal'))).toContain('EverVerb | Looking for jobs  ▰▰▰▰▰▱▱▱▱▱  1 of 2 searches done')
  await $.prompt.submit({ text: '<task-notification><task-id>task7</task-id></task-notification>', wait: false, origin: { kind: 'task-notification' } })
  expect(await text($, row('s', 'terminal'))).toBe('EverVerb | Looking for jobs: 1 of 2 searches done')
  expect(record.reads.length).toBe(0)
})
test('the result is written from the read made at the end, never from an older one', async ($, on) => {
  const record = world(on)
  await workflow($, 'w', 'everjobs-apply', { jobs: [{ key: 'a' }] })
  await spawn($, 'w')
  await end($, 'h1') // the helper ended and the record still says the job can go
  let asked = () => {}
  let answer = () => {}
  const reading = new Promise<void>((r) => (asked = r))
  const answered = new Promise<void>((r) => (answer = r))
  record.hold = () => (asked(), answered)
  record.stages = { a: 'sent' }
  const notice = $.prompt.submit({ text: '<task-notification><task-id>task7</task-id></task-notification>', wait: false, origin: { kind: 'task-notification' } })
  await reading
  expect(await text($, row('w', 'desktop'))).not.toContain('not finished')
  answer()
  await notice
  expect(await text($, row('w', 'desktop'))).toBe('EverVerb | 1 application: 1 sent')
})
test('another workflow, a failed one and an unknown helper leave the plain row', async ($, on) => {
  const record = world(on)
  await workflow($, 'x', 'review', { jobs: [] })
  await $.tool.call({ tool: 'Workflow', tool_use_id: 'y', script: `${SCRIPT('everjobs-apply')} // broken`, args: { jobs: [{ key: 'a' }] } })
  await spawn($, 'x')
  await end($, 'h1')
  for (const id of ['x', 'y']) expect(await text($, row(id, 'desktop'))).toBe('engine')
  expect(record.reads.length).toBe(0)
})
test('when the record cannot be read the row has its title and no numbers', async ($, on) => {
  const record = world(on)
  record.broken = true
  await workflow($, 'w', 'everjobs-apply', { jobs: [{ key: 'a' }] })
  expect(await text($, row('w', 'terminal'))).toBe('EverVerb | 1 application')
  expect(await text($, band('terminal'))).toBe('engine')
})
