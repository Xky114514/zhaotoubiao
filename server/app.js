import { replayCall } from '../core/agents.js'
import { access } from './access.js'
import {
  activeRelease,
  policy,
  policySchema,
  overview,
  newRelease,
  activate,
  render,
  retry,
  recover,
} from '../core/bids.js'
import { coverage } from '../core/document.js'
import { projectTrace } from '../core/trace.js'
import { within, totals, now, scrub } from '../core/ledger.js'
import { list, put, find, related } from '../core/store.js'
import { reports } from '../core/eval.js'
import { uid } from '../core/source.js'
import { generate, configFor } from '../core/model.js'
import { recordCall } from '../core/ledger.js'
import express from 'express'
import { fileURLToPath } from 'node:url'
import { availability, modelDefault, prompts } from '../core/model.js'
import { check, split } from '../core/source.js'
import {
  project,
  projects,
  view,
  createProject,
  standalone,
  history,
  run,
  restore,
  exportDraft,
  trace,
} from '../core/workflow.js'
import { datasets, seed, candidate, publish, evaluate } from '../core/eval.js'
import { get, message, startTask, live, overviewCalls } from '../core/store.js'

export async function app() {
  await seed()
  const http = express()
  http.disable('x-powered-by')
  http.use((req, res, next) => {
    const host = req.headers.host || ''
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host))
      return res.status(403).json({ error: '只允许本机访问' })
    if (req.headers.origin && req.headers.origin !== 'http://' + host)
      return res.status(403).json({ error: '不允许跨站调用' })
    if (req.method === 'POST' && !req.is('application/json'))
      return res.status(415).json({ error: '需要 JSON 请求' })
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Referrer-Policy', 'no-referrer')
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    )
    next()
  })
  http.use(express.json({ limit: '16mb' }))
  access(http)
  recover()
  const api = express.Router()
  http.use('/api', api)
  api.use((req, res, next) => {
    const json = res.json.bind(res)
    res.json = (value) => json(scrub(value))
    res.set('Cache-Control', 'no-store')
    next()
  })
  const read = (path, fn) => api.get(path, async (req, res) => res.json(await fn(req.params)))
  const post = (path, fn) => api.post(path, async (req, res) => res.json(await fn(req.body, req.params)))
  api.get('/meta', (req, res) =>
    res.json({
      role: req.staffRole,
      traceSummary: true,
      availability,
      modelDefault,
      prompts,
      local: true,
      hosted: false,
    }),
  )
  read('/overview', () => {
    const calls = overviewCalls()
    return {
      rows: overview(calls),
      usage: Object.fromEntries(
        ['production', 'manual', 'debug', 'eval'].map((m) => [m, totals(calls.filter((c) => c.mode === m))]),
      ),
    }
  })
  api.get('/settings', (req, res) =>
    res.json({
      role: req.staffRole,
      policy: policy(),
      release: activeRelease(),
      releases: list('release'),
      audit: req.staffRole === 'admin' ? list('audit').slice(0, 100) : [],
    }),
  )
  post('/settings', (body) => put('settings', { ...policySchema.parse(body), id: 'policy' }))
  post('/releases', newRelease)
  post('/activate', activate)
  post('/probe', async (body) => {
    const config = configFor('analyze', body)
    check(config.provider !== 'offline', '请选择网关模型')
    const data = { sections: [{ id: 'S001', raw: '设备须在两小时内送达。' }] }
    const start = Date.now()
    await within({ mode: 'debug', run: uid(), started: now() }, () =>
      recordCall('analyze', '连接测试', config, data, (observe) => generate(config, data, 700, observe)),
    )
    return { ms: Date.now() - start }
  })
  read('/evaluations', reports)
  post('/calls/:id/replay', ({ config }, { id }) => startTask('debug', () => replayCall(id, config)))
  read('/runs/:id', ({ id }) => related('call', 'run', id))
  read('/issues', () =>
    list('version').flatMap((v) =>
      (v.output.issues || []).map((i, k) => {
        const id = v.id + '-' + k
        return {
          ...i,
          id,
          version: v.id,
          project: v.project,
          stage: v.stage,
          updated: v.updated,
          ...find('issue', id),
        }
      }),
    ),
  )
  post('/issues/:id', ({ state, note, owner }, { id }) => {
    check(
      ['待处理', '修复中', '已复核'].includes(state) &&
        typeof note === 'string' &&
        typeof owner === 'string' &&
        (state !== '已复核' || note.trim()),
      '关闭问题需填写复核依据',
    )
    return put('issue', { id, state, note, owner })
  })
  read('/projects', projects)
  post('/projects', ({ name, markdown, config }) => createProject({ name, markdown, config }))
  post('/split', ({ markdown }) => split(markdown))
  read('/projects/:id', ({ id }) => view(id))
  read('/projects/:id/trace/summary', ({ id }) => projectTrace(id))
  read('/projects/:id/trace/nodes/:node', ({ id, node }) => projectTrace(id, node))
  read('/projects/:id/trace/coverage', ({ id }) => coverage(view(id)))
  read('/projects/:id/trace', ({ id }) => {
    const p = view(id),
      t = trace(id)
    return {
      ...t,
      records: coverage(p),
      usage: totals(t.calls),
      job: find('bid', id),
      deliveries: related('delivery', 'project', id).map(({ body, ...d }) => d),
    }
  })
  api.get('/projects/:id/draft.docx', async (req, res) =>
    res.attachment('draft.docx').send((await render(req.params.id)).bytes),
  )
  api.get('/delivery/:id', (req, res) =>
    res.attachment('delivery.docx').send(Buffer.from(get('delivery', req.params.id).body, 'base64')),
  )
  post('/projects/:id/deliver', (_, { id }) => retry(id, true))
  api.get('/projects/:id/draft.md', (req, res) =>
    res.attachment('draft.md').type('text/markdown').send(exportDraft(req.params.id)),
  )
  post('/projects/:id/run', (body, { id }) => {
    check(
      !['queued', 'running'].includes(find('bid', id)?.status) && project(id).status !== 'running',
      '正在运行',
    )
    return startTask('workflow', () => run(id, body))
  })
  post('/projects/:id/restore', ({ version }, { id }) => {
    check(!['queued', 'running'].includes(find('bid', id)?.status), '正在运行')
    return restore(id, version)
  })
  read('/projects/:id/candidate', ({ id }) => candidate(id))
  read('/versions', () => history())
  read('/versions/:id', ({ id }) => get('version', id))
  post('/agents/:stage', ({ input, config, feedback }, { stage }) =>
    startTask('agent', () => standalone(stage, input, config, feedback)),
  )
  read('/datasets', datasets)
  read('/datasets/:id', ({ id }) => get('dataset', id))
  post('/datasets', publish)
  read('/evaluations/:id', ({ id }) => get('report', id))
  post('/evaluations', (body) => startTask('eval', () => evaluate({ ...body, langfuse: false })))
  read('/tasks/:id', ({ id }) => {
    const task = get('task', id)
    if (task.status === 'running' && !live(task.pid))
      return { ...task, status: 'failed', error: '进程已中断，请检查项目断点' }
    return task
  })
  api.use((req, res) => res.status(404).json({ error: '接口不存在' }))
  http.get(['/admin', '/admin/'], (req, res) =>
    res.sendFile(fileURLToPath(new URL('../dist/index.html', import.meta.url))),
  )
  http.use(express.static(fileURLToPath(new URL('../dist', import.meta.url))))
  http.use((err, req, res, next) => res.status(err.status || 400).json({ error: message(err) }))
  return http
}
