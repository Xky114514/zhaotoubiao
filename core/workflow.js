import { check, uid, split, hash } from './source.js'
import { ids, configFor, configSchema } from './model.js'
import { execute, compose } from './agents.js'
import { put, get, list, related, atomic, message, live } from './store.js'
import { within, current, callsFor, totals, now, scrub } from './ledger.js'
import { z } from 'zod'

const time = () => new Date().toISOString()
export function createProject({ name, markdown, config, fixture = false, tenant, release, configs, policy }) {
  const started = time(),
    clock = performance.now()
  const sections = split(markdown)
  const parsing = { started, ms: Math.round(performance.now() - clock) }
  const title = (name || sections[0].title).trim().slice(0, 150)
  check(title, '项目名不能为空')
  return put(
    'project',
    {
      name: title,
      parsing,
      sections,
      markdown,
      sourceVersion: hash(markdown),
      created: time(),
      config: configSchema.parse(config || {}),
      active: {},
      fixture,
      tenant,
      release,
      configs,
      policy,
      status: 'ready',
    },
    true,
  )
}
export function project(id) {
  let p = get('project', id)
  if (p.status === 'running' && !live(p.pid))
    p = atomic(() => {
      const current = get('project', id)
      if (current.status === 'running' && !live(current.pid))
        return put('project', { ...current, status: 'failed', error: '上次运行中断，可从已完成的步骤继续' })
      return current
    })
  return p
}
export const projects = () =>
  list('project').map((p) => ({
    id: p.id,
    name: p.name,
    status: p.status,
    fixture: p.fixture,
    updated: p.updated,
  }))
export const history = (id) =>
  (id ? related('version', 'project', id) : list('version')).map(
    ({ input, output, config, cache, ...v }) => ({
      ...v,
      model: config.model,
      provider: config.provider,
      promptVersion: config.promptVersion,
    }),
  )
export function view(id) {
  const p = project(id)
  return {
    ...p,
    results: Object.fromEntries(Object.entries(p.active).map(([s, v]) => [s, get('version', v).output])),
    history: history(id),
    progress: p.attempt ? get('attempt', p.attempt).progress : [],
  }
}
export function context(p) {
  const input = { sections: p.sections }
  for (const s of ids)
    if (p.active[s]) {
      const out = get('version', p.active[s]).output
      if (s === 'review') input.approval = out
      else if (s !== 'assess') Object.assign(input, out)
    }
  return input
}
export function exportDraft(id) {
  const p = project(id)
  check(p.active.write, '请先生成正文')
  return '# ' + p.name + '\n\n' + compose(get('version', p.active.write).output.chapters)
}
export async function standalone(stage, input, config, feedback) {
  const started = time(),
    run = uid(),
    v = await within({ run, mode: 'debug', started, policy: { retries: 2, parallel: 3 } }, () =>
      execute(stage, input, config, { feedback }),
    )
  return put(
    'version',
    { ...v, run, usage: totals(callsFor(run)), started, feedback, version: 1, mode: 'standalone' },
    true,
  )
}
const command = z
  .object({
    stage: z.enum(ids).optional(),
    node: z.string().optional(),
    nodes: z.array(z.string()).min(1).optional(),
    feedback: z.string().max(6000).optional(),
    resume: z.boolean().optional(),
    config: configSchema.optional(),
    configs: z.partialRecord(z.enum(ids), configSchema).optional(),
    through: z.enum(ids).optional(),
    basedOn: z.string().optional(),
  })
  .strict()
function begin(id, body) {
  project(id)
  return atomic(() => {
    const p = get('project', id)
    check(p.status !== 'running', '项目正在运行，请等待当前任务结束')
    const cmd = command.parse(body)
    if (cmd.basedOn) check(cmd.basedOn === p.updated, '项目版本已更新，请刷新后再试')
    let start = cmd.stage || ids.find((s) => !p.active[s])
    if (cmd.resume && ['failed', 'checkpoint'].includes(p.status) && p.pending) {
      check(
        !cmd.stage && !cmd.node && !cmd.config && !cmd.configs && !cmd.feedback,
        '续跑使用原配置，修改配置请重新运行',
      )
      const attempt = get('attempt', p.attempt)
      check(
        attempt.promptVersion === configFor(p.pending.stage, p.pending.config).promptVersion,
        'Prompt 已变化，请重新运行当前步骤',
      )
      put(
        'event',
        {
          project: id,
          run: attempt.run,
          attempt: attempt.id,
          stage: attempt.stage,
          type: '断点恢复',
          previousStatus: p.status,
          reused: attempt.progress.length,
        },
        true,
      )
      return put('project', { ...p, pid: process.pid, status: 'running', error: null })
    }
    if (!start) throw Error('本轮已完成，请明确选择需要重新运行的 Agent')
    const index = ids.indexOf(start)
    check(
      ids.slice(0, index).every((s) => p.active[s]),
      '上游步骤未完成',
    )
    check(index < 3 || context(p).approval?.passed, '目录评审未通过，请先手动触发修正')
    check(
      !cmd.node ||
        (start === 'write' &&
          p.active.write &&
          context(p).nodes.some((n) => n.id === cmd.node || n.units?.includes(cmd.node))),
      '局部重写需要有效的章节及已有正文',
    )
    if (cmd.nodes)
      check(
        start === 'write' &&
          p.active.write &&
          cmd.nodes.every((id) => context(p).nodes.some((n) => n.id === id || n.units?.includes(id))),
        '局部重写范围无效',
      )
    const end = cmd.through || 'assess'
    check(ids.indexOf(end) >= index, '结束步骤早于起始步骤')
    const configs = { ...p.configs, ...cmd.configs }
    const settings = cmd.config || configs[start] || p.config
    if (cmd.config) configs[start] = cmd.config
    const pending = {
      stage: start,
      through: end,
      config: settings,
      node: cmd.node,
      nodes: cmd.nodes,
      feedback: cmd.feedback,
    }
    return resetStage({ ...p, configs }, pending)
  })
}
function resetStage(p, pending) {
  const { stage, config } = pending
  const prior = { ...p.active },
    active = { ...prior }
  for (const s of ids.slice(ids.indexOf(stage))) delete active[s]
  const attempt = put(
    'attempt',
    {
      project: p.id,
      run: current().run,
      runStarted: current().started,
      mode: current().mode,
      stage,
      prior,
      pending,
      started: time(),
      promptVersion: configFor(stage, config).promptVersion,
      progress: [],
      cache: {},
    },
    true,
  )
  return put('project', {
    ...p,
    pid: process.pid,
    status: 'running',
    pending,
    active,
    attempt: attempt.id,
    error: null,
  })
}
export async function run(id, body = {}, slice = false) {
  if (!current().run) {
    const p = project(id),
      prior = body.resume && p.attempt ? get('attempt', p.attempt) : null,
      runId = prior?.run || uid()
    return within(
      { run: runId, project: id, mode: 'manual', policy: p.policy, started: prior?.runStarted || now() },
      () => run(id, body, slice),
    )
  }
  let p = begin(id, body)
  try {
    while (p.status === 'running') {
      const { stage, config, node, feedback, through } = p.pending
      const a = get('attempt', p.attempt)
      const input = context(p)
      const previous = a.prior[stage] ? get('version', a.prior[stage]).output : undefined
      const result = await within({ attempt: a.id }, () =>
        execute(stage, input, config, {
          slice,
          session: id,
          node,
          nodes: p.pending.nodes,
          feedback,
          previous: previous?.chapters,
          cache: a.cache,
          onSpan(span) {
            const spans = (a.spans ??= {})
            if (span.status === 'pending') delete spans[span.id]
            else spans[span.id] = scrub(span)
            put('attempt', a)
          },
          onProgram(step) {
            ;(a.programs ??= []).push(step)
            put('attempt', a)
          },
          onProgress(call, response) {
            if (call.cached) return
            a.cache[call.key] = response
            a.progress.push(call.label)
            put('attempt', a)
          },
        }),
      )
      if (result.partial) return put('project', { ...p, status: 'checkpoint', pid: null })
      p = atomic(() => {
        const version = history(id).filter((v) => v.stage === stage).length + 1
        const v = put(
          'version',
          {
            ...result,
            project: id,
            run: current().run,
            nodes: p.pending.nodes,
            version,
            started: a.started,
            parents: p.active,
            previous: a.prior[stage],
            node,
            feedback,
            mode: 'workflow',
            attempt: a.id,
          },
          true,
        )
        put('attempt', { ...a, cache: {}, completed: v.id, finished: time() })
        const active = { ...p.active, [stage]: v.id }
        const next = { ...p, active, attempt: null, pending: null, pid: null }
        if (result.output.passed === false) return put('project', { ...next, status: 'blocked' })
        if (stage === through)
          return put('project', { ...next, status: stage === 'assess' ? 'done' : 'paused' })
        const step = ids[ids.indexOf(stage) + 1]
        const nextProject = resetStage(next, { stage: step, through, config: p.configs?.[step] || p.config })
        return slice ? put('project', { ...nextProject, status: 'checkpoint', pid: null }) : nextProject
      })
    }
    return p
  } catch (e) {
    const failure = message(e)
    atomic(() => {
      put('project', { ...p, status: 'failed', pid: null, error: failure })
      const a = get('attempt', p.attempt)
      put('attempt', { ...a, errors: [...(a.errors || []), { at: time(), message: failure }] })
    })
    throw e
  }
}
export function restore(id, version) {
  return atomic(() => {
    const p = get('project', id),
      v = get('version', version)
    check(v.project === id && p.status !== 'running', '此版本不属于当前项目，或项目正在运行')
    const active = { ...v.parents, [v.stage]: v.id }
    put('event', { project: id, type: 'restore', before: p.active, active }, true)
    return put('project', {
      ...p,
      active,
      status: v.output.passed === false ? 'blocked' : v.stage === 'assess' ? 'done' : 'paused',
      pending: null,
      attempt: null,
      pid: null,
      error: null,
    })
  })
}
export function trace(id) {
  return {
    attempts: related('attempt', 'project', id).map(({ cache, ...a }) => a),
    calls: related('call', 'project', id).reverse(),
    events: related('event', 'project', id),
  }
}
