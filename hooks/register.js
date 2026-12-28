// The progress line of a search or a batch of forms, and one line above the prompt while something waits. It only draws: it answers no
// question, gives no yes, adds no text for the model, and reads the record through `J list --keys`, which writes nothing.
import { atom, read, update } from 'claude-code'

const runs = atom({ plugin: 'everjobs', key: 'runs' }, {})
const WAIT = ['needs_yes', 'question', 'filled']
const STOP = ['stopped', 'left_out', 'never', 'site_not_allowed']

const change = async ($, id, fn) => {
  if ((await read($, runs))[id]) await update($, runs, (all) => ({ ...all, [id]: fn(all[id]) }))
}
const drop = ($, id) => update($, runs, ({ [id]: gone, ...rest }) => rest)

// The run that a Workflow call of this skill starts, or nothing for any other call.
function runOf(e) {
  const kind = /name:\s*'everjobs-(find|apply)'/.exec(e.script || '')?.[1]
  if (!kind || e.agentId) return
  try {
    const args = typeof e.args === 'string' ? JSON.parse(e.args) : e.args
    const keys = kind === 'apply' ? args.jobs.map((j) => j.key) : []
    const total = kind === 'apply' ? keys.length : args.agents.length
    const label = kind === 'apply' ? `${total} application${total === 1 ? '' : 's'}` : args.agents.every((a) => a.kind === 'finder') ? 'Looking for jobs' : 'Reading what was found'
    return { kind, label, total, keys, live: [], ended: 0, over: false }
  } catch {}
}

async function readStages($, id) {
  const run = (await read($, runs))[id]
  if (run?.kind !== 'apply') return
  try {
    for (let tries = 0; tries < 3; tries++) {
      const { stdout } = await $.process.run(['node', `${$.plugin.root}/skills/everjobs-start/scripts/j.mjs`, 'list', '--keys', ...run.keys], { timeoutMs: 10000 })
      const out = JSON.parse(stdout)
      if (out.ok) return await change($, id, (r) => ({ ...r, stages: out.jobs.map((j) => j.stage) }))
      if (out.why !== 'busy') return
      await $.clock.sleep(300)
    }
  } catch {} // no node, or no answer: the line keeps what it has
}
// One read at a time, and helpers that end together share it.
const due = new Set()
let reading = null
function refresh($, id) {
  due.add(id)
  reading ||= (async () => {
    for (const next of due) {
      due.delete(next)
      await readStages($, next)
    }
    reading = null
  })()
  return reading
}

const count = (run, stages) => (run.stages || []).filter((s) => stages.includes(s)).length
function result(run) {
  if (run.kind === 'find') {
    const what = run.total === 1 ? 'search' : 'searches'
    return `${run.label}: ${run.ended} of ${run.total} ${run.label === 'Looking for jobs' ? what : 'parts'} done`
  }
  if (!run.stages) return run.label
  const [sent, wait, stop, unknown] = [['sent'], WAIT, STOP, ['unknown']].map((s) => count(run, s))
  const open = run.total - sent - wait - stop - unknown
  const parts = [`${sent} sent`, wait && `${wait} waiting for you`, stop && `${stop} stopped`, unknown && `${unknown} may or may not have gone out`, open && `${open} not finished`]
  return `${run.label}: ${parts.filter(Boolean).join(', ')}`
}

export const register = (on) => {
  on('tool.call', { tool: 'Workflow' }, async ($, e, next) => {
    const run = runOf(e)
    if (!run) return next(e)
    const id = e.tool_use_id
    await update($, runs, (all) => ({ ...all, [id]: run }))
    const out = await next(e)
    const task = out.result?.taskId
    if (!task || out.result.error) await drop($, id)
    else {
      await change($, id, (r) => ({ ...r, task }))
      await refresh($, id)
    }
    return out
  })

  on('agent.spawn', async ($, e, next) => {
    const out = await next(e)
    if (e.workflow && out.agentId) await change($, e.tool_use_id, (r) => ({ ...r, live: [...r.live, out.agentId], over: false }))
    return out
  })

  // A helper's end moves the line. A main turn that ends with no helper at work ends the run; a later helper opens it again.
  on('turn.complete', async ($, e, next) => {
    for (const [id, run] of Object.entries(await read($, runs))) {
      if (e.agentId ? !run.live.includes(e.agentId) : run.over || !run.ended || run.live.length) continue
      if (e.agentId) await change($, id, (r) => ({ ...r, live: r.live.filter((a) => a !== e.agentId), ended: r.ended + 1 }))
      await refresh($, id)
      // over only after the read: the result line is written from what it found
      if (!e.agentId) await change($, id, (r) => ({ ...r, over: true }))
    }
    return next(e)
  })

  // The notice that a workflow ended names its task.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'task-notification') {
      for (const [id, run] of Object.entries(await read($, runs))) {
        if (run.over || !run.task || !e.text.includes(run.task)) continue
        await refresh($, id)
        await change($, id, (r) => ({ ...r, live: [], over: true }))
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (e.props.tool !== 'Workflow' || e.props.isExpanded || e.props.isErrored) return next(e)
    const run = (await read($, runs))[e.props.tool_use_id]
    if (!run) return next(e)
    const { Box, Text, Progress } = $.ui.resolve(e)
    let line = h(Text, null, result(run))
    if (!run.over) {
      const value = run.kind === 'find' ? run.ended : run.stages && count(run, ['sent', 'unknown', ...WAIT, ...STOP])
      const sent = run.kind === 'find' ? ` ${run.label === 'Looking for jobs' ? 'searches' : 'parts'} done` : `, ${count(run, ['sent'])} sent`
      const valueText = `${value} of ${run.total}${sent}`
      const filled = Math.round((10 * value) / run.total)
      if (value === undefined) line = h(Text, null, run.label)
      // A row of the terminal draws a Progress as words only, so the bar is drawn here.
      else if (e.surface === 'terminal') line = h(Text, null, `${run.label}  ${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)}  ${valueText}`)
      else line = h(Progress, { label: run.label, value, max: run.total, valueText })
    }
    return h(Box, { gap: 1 }, h(Text, { bold: true }, 'EverVerb'), line)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const live = Object.values(await read($, runs)).filter((r) => r.kind === 'apply' && !r.over)
    const sum = (stage) => live.reduce((n, r) => n + count(r, [stage]), 0)
    const parts = [[sum('needs_yes'), 'to approve'], [sum('question'), 'with a question'], [sum('filled'), 'to submit']].filter(([n]) => n)
    if (e.props.hasSurvey || !parts.length) return next(e)
    const { Text } = $.ui.resolve(e)
    return h(Text, null, `EverVerb, waiting for you: ${parts.map((p) => p.join(' ')).join(', ')}`)
  })
}
