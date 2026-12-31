// The row of a search, and one line with a bar above the prompt while a batch of forms is open. It only draws: it answers no question, gives no
// yes, adds no text for the model, and reads the record through `progress.mjs`, which writes nothing.
import { atom, read, update } from 'claude-code'

const runs = atom({ plugin: 'everjobs', key: 'runs' }, {})
const batch = atom({ plugin: 'everjobs', key: 'batch' }, null)

const change = async ($, id, fn) => {
  if ((await read($, runs))[id]) await update($, runs, (all) => ({ ...all, [id]: fn(all[id]) }))
}

// The run that a Workflow call of this skill starts, or nothing for any other call. A later call passes the saved script file.
function runOf(e) {
  if (e.agentId || !(/name:\s*'everjobs-(wave|find)'/.test(e.script || '') || /everjobs-(wave|find)-wf_/.test(e.scriptPath || ''))) return
  try {
    const { agents } = typeof e.args === 'string' ? JSON.parse(e.args) : e.args
    if (!agents.length || agents.some((a) => a.kind === 'raw')) return // contacts: not a search
    const label = agents.every((a) => a.kind === 'finder') ? 'Looking for jobs' : 'Reading what was found'
    return { label, total: agents.length, live: [], ended: 0, over: false }
  } catch {}
}
// The host draws its own bar and count of helpers, during a run and for a while after it. So the row has its title, then "done", and a
// count only when not every helper finished.
function said({ label, total, ended, over }) {
  if (!over) return label
  if (ended === total) return `${label}: done`
  return `${label}: ${ended} of ${total} ${label === 'Looking for jobs' ? 'searches' : 'parts'} done`
}

// One read at a time; a command that ends during a read is read after it.
let again = false
let reading = null
function refresh($) {
  again = true
  reading ||= (async () => {
    while (again) {
      again = false
      let now = null
      try {
        const { stdout } = await $.process.run(['node', `${$.plugin.root}/skills/everjobs-start/scripts/progress.mjs`], { timeoutMs: 10000 })
        const out = JSON.parse(stdout)
        if (out.batch) now = { jobs: out.jobs }
      } catch {} // no node, or no answer: no line
      await update($, batch, () => now)
    }
    reading = null
  })()
  return reading
}

function line({ jobs }) {
  const parts = (words) => words.map(([stage, what]) => [jobs.filter((j) => j.stage === stage).length, what]).filter(([n]) => n).map((p) => p.join(' ')).join(', ')
  const done = parts([['sent', 'sent'], ['stopped', 'stopped'], ['unknown', 'may or may not have gone out']])
  const waits = parts([['approve', 'to approve'], ['question', 'with a question'], ['submit', 'to submit']])
  if (!waits) return done && `EverVerb: ${done}`
  return done ? `EverVerb: ${done}. Waiting for you: ${waits}` : `EverVerb, waiting for you: ${waits}`
}

export const register = (on) => {
  on('tool.call', { tool: 'Workflow' }, async ($, e, next) => {
    const run = runOf(e)
    if (!run) return next(e)
    const id = e.tool_use_id
    await update($, runs, (all) => ({ ...all, [id]: run }))
    const out = await next(e)
    const task = out.result?.taskId
    if (!task || out.result.error) await update($, runs, ({ [id]: gone, ...rest }) => rest)
    else await change($, id, (r) => ({ ...r, task }))
    return out
  })

  // Every change of a batch is a command of the skill, from the session or from a helper. Nothing is read until a batch is opened here.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const out = await next(e)
    const command = /\bjobs\.mjs['"]?\s+(.*)/.exec(e.command || '')?.[1]
    if (command !== undefined && (/^(batch open|apply next)\b/.test(command) || (await read($, batch)))) await refresh($)
    return out
  })

  on('agent.spawn', async ($, e, next) => {
    const out = await next(e)
    if (e.workflow && out.agentId) await change($, e.tool_use_id, (r) => ({ ...r, live: [...r.live, out.agentId], over: false }))
    return out
  })

  // A helper's end counts. A main turn that ends with no helper at work ends the run; a later helper opens it again.
  on('turn.complete', async ($, e, next) => {
    for (const [id, run] of Object.entries(await read($, runs))) {
      if (e.agentId ? !run.live.includes(e.agentId) : run.over || !run.ended || run.live.length) continue
      await change($, id, (r) => (e.agentId ? { ...r, live: r.live.filter((a) => a !== e.agentId), ended: r.ended + 1 } : { ...r, over: true }))
    }
    return next(e)
  })

  // The notice that a workflow ended names its task.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'task-notification') {
      for (const [id, run] of Object.entries(await read($, runs))) {
        if (!run.over && run.task && e.text.includes(run.task)) await change($, id, (r) => ({ ...r, live: [], over: true }))
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (e.props.tool !== 'Workflow' || e.props.isExpanded || e.props.isErrored) return next(e)
    const run = (await read($, runs))[e.props.tool_use_id]
    if (!run) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return h(Box, { gap: 1 }, h(Text, { bold: true }, 'EverVerb'), h(Text, null, said(run)))
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const open = await read($, batch)
    if (e.props.hasSurvey || !open?.jobs.length) return next(e)
    const { Progress } = $.ui.resolve(e)
    // Forms that are no longer open: sent, stopped, or waiting for the person.
    const done = open.jobs.filter((j) => j.stage !== 'open').length
    return h(Progress, { label: line(open) || 'EverVerb', value: done, max: open.jobs.length, valueText: `· ${done} of ${open.jobs.length}` })
  })
}
