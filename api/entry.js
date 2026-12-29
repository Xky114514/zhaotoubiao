import { cloudPortfolio, daily } from '../core/cloud-portfolio.js'
import { createTrial } from '../core/bids.js'
import { adminTender } from '../core/cloud-customer.js'
import { workspaceStep } from '../core/cloud-step.js'
import { startEvaluation, advanceEvaluation } from '../core/eval.js'
import { rolePrompts, roleNames } from '../core/roles.js'
import { summary, settings, saveSettings, probe, issues, updateIssue } from '../core/management.js'
import { customerRequest, customerTenant } from '../core/cloud-customer.js'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { advanceBid, retry, policy, activeRelease, newRelease, activate } from '../core/bids.js'
import { coverage } from '../core/document.js'
import { projectTrace } from '../core/trace.js'
import { scrub } from '../core/ledger.js'
import { replayCall } from '../core/agents.js'
import { get as readBlob, put as saveBlob } from '@vercel/blob'
import { gzipSync, gunzipSync } from 'node:zlib'
import { scoped, find, related, put, get, message } from '../core/store.js'
import { check, split } from '../core/source.js'
import { prompts, modelDefault, availability } from '../core/model.js'
import { flush, langfuseStatus } from '../core/langfuse.js'
import { view, project, projects, createProject, restore, run, standalone } from '../core/workflow.js'
import { seed, reports, datasets, evaluate, candidate, publish } from '../core/eval.js'

const production = process.env.VERCEL_ENV === 'production'
const key = production ? 'tender-analysis/production-v1.json.gz' : 'tender-analysis/preview-v1.json.gz'
function authorize(req, res, resource) {
  const secret = process.env.BID_ADMIN_KEY
  if (!secret) {
    res.status(503).json({ error: '未配置云端登录' })
    return false
  }
  const sign = (v) => createHmac('sha256', secret).update(v).digest('hex')
  const equal = (a, b) => timingSafeEqual(Buffer.from(sign(a)), Buffer.from(sign(b)))
  if (resource === 'session' && req.method === 'POST') {
    const logout = req.body?.logout
    if (!logout && !equal(String(req.body?.key || ''), secret)) {
      res.status(401).json({ error: '密钥无效' })
      return false
    }
    const expires = String(Date.now() + 86400000)
    res.setHeader(
      'Set-Cookie',
      '__Host-bid=' +
        (logout ? '' : expires + '.' + sign('session:' + expires)) +
        '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' +
        (logout ? 0 : 86400),
    )
    res.json({ ok: true })
    return false
  }
  const cookie = req.headers.cookie?.match(/(?:^|;\s*)__Host-bid=(\d+)\.([a-f0-9]{64})(?:;|$)/)
  if (cookie && Number(cookie[1]) > Date.now() && equal(cookie[2], sign('session:' + cookie[1]))) return true
  res.status(401).json({ error: '请登录管理后台' })
  return false
}
async function advance(task, cmd) {
  try {
    const p = await run(task.project, cmd, true)
    return put('task', {
      ...task,
      status: p.status === 'checkpoint' ? 'running' : 'done',
      advance: p.status === 'checkpoint',
      checkpoint: p.attempt,
      resultId: p.id,
    })
  } catch (e) {
    return put('task', { ...task, status: 'failed', error: message(e) })
  }
}
export async function route(method, url, b = {}) {
  const [type, id, op, sub, node] = url.replace(/^\/api\//, '').split('/')
  if (method === 'GET') {
    switch (type) {
      case 'overview':
        return summary()
      case 'release': {
        const { id, name } = activeRelease()
        return { id, name }
      }
      case 'settings':
        return settings('admin')
      case 'issues':
        return issues()
      case 'runs':
        return related('call', 'run', id)
      case 'meta':
        return {
          prompts,
          rolePrompts,
          roleNames,
          modelDefault,
          availability,
          langfuse: await langfuseStatus(true),
          hosted: true,
          role: 'admin',
          traceSummary: true,
          login: production && process.env.BID_REQUIRE_ADMIN_LOGIN === '1',
        }
      case 'projects':
        if (op === 'trace' && sub === 'summary') return projectTrace(id)
        if (op === 'trace' && sub === 'nodes' && node) return projectTrace(id, node)
        if (op === 'trace' && sub === 'coverage') return coverage(view(id))
        if (op === 'candidate') return candidate(id)
        if (!op) return id ? view(id) : projects()
        break
      case 'versions':
        return get('version', id)
      case 'datasets':
        return id ? get('dataset', id) : datasets()
      case 'tasks':
        return get('task', id)
      case 'evaluations':
        return id ? get('report', id) : reports()
    }
  }
  if (method === 'POST') {
    if (type === 'settings') return saveSettings(b)
    if (type === 'releases') return newRelease(b)
    if (type === 'activate') return activate(b)
    if (type === 'probe') return probe(b)
    if (type === 'issues' && id) return updateIssue(b, { id })
    if (type === 'calls' && op === 'replay')
      return put('task', { status: 'done', resultId: (await replayCall(id, b.config)).id })
    if (type === 'split') return split(b.markdown)
    if (type === 'projects' && !id) {
      if (b.engine === 4) return createTrial(b, null)
      const release = b.release ? activeRelease() : null
      if (release) check(release.id === b.release, '发布版本已变化，请重新打开新建项目')
      return createProject({
        name: b.name,
        markdown: b.markdown,
        config: release?.configs.analyze ?? b.config,
        release: release?.id,
        configs: release?.configs,
        policy: policy(),
      })
    }
    if (type === 'projects' && op === 'retry') return advanceBid(retry(id, true, null))
    if (type === 'projects' && ['run', 'restore'].includes(op))
      check(!['queued', 'running'].includes(find('bid', id)?.status), '客户任务正在运行')
    if (type === 'projects' && op === 'restore') return restore(id, b.version)
    if (type === 'projects' && op === 'run') return advance({ project: id, kind: 'workflow' }, b)
    if (type === 'tasks' && op === 'advance') {
      const t = get('task', id)
      if (!t.advance) return t
      if (t.kind === 'tender-eval') return advanceEvaluation(t)
      check(t.checkpoint === project(t.project).attempt, '此任务已被后续版本替代')
      return advance(t, { resume: true })
    }
    if (type === 'datasets') return publish(b)
    if (
      type === 'evaluations' &&
      b.release &&
      get('release', b.release).engine === 4 &&
      Object.values(get('release', b.release).configs).some((c) => c.provider !== 'offline')
    )
      return startEvaluation({ ...b, langfuse: false })
    if (type === 'agents' || type === 'evaluations') {
      const result =
        type === 'agents'
          ? await standalone(id, b.input, b.config, b.feedback)
          : await evaluate({ ...b, langfuse: false })
      return put('task', { status: 'done', resultId: result.id })
    }
  }
  throw Error('无效的 API 请求')
}
export async function initialize() {
  await seed()
  const d = get('dataset', 'demo-campus')
  const p = createProject({ name: '青禾实验学校食堂食材配送服务', markdown: d.markdown, fixture: true })
  await run(p.id)
}
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!production && process.env.VERCEL_ENV !== 'preview')
    return res.status(403).json({ error: '仅限云端工作区' })
  const workbench = 'https://gd-tender-analysis.vercel.app'
  const fromWorkbench = req.headers.origin === workbench
  if (fromWorkbench) {
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Origin', workbench)
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key')
    res.setHeader('Access-Control-Max-Age', '600')
    if (req.method === 'OPTIONS') return res.status(204).end()
  } else if (req.headers.origin && req.headers.origin !== 'https://' + req.headers.host)
    return res.status(403).json({ error: '禁止跨站请求' })
  if (req.method === 'POST' && !req.headers['content-type']?.startsWith('application/json'))
    return res.status(415).json({ error: '仅接受 JSON' })
  try {
    const url = new URL(req.url, 'https://localhost')
    const path = req.query?.path || url.searchParams.get('path') || url.pathname
    const resource = String(path).replace(/^\/?api\//, '')
    if (resource === 'daily') {
      if (
        req.method !== 'GET' ||
        !process.env.CRON_SECRET ||
        req.headers.authorization !== 'Bearer ' + process.env.CRON_SECRET
      )
        return res.status(401).end()
      return res.json(await daily())
    }
    const customer = resource === 'customer'
    if (!customer && fromWorkbench) return res.status(403).json({ error: '仅开放工作台分析接口' })
    const requireCustomerKey = production && process.env.BID_REQUIRE_CUSTOMER_KEY === '1'
    const tenant =
      customer && (requireCustomerKey ? customerTenant(req.headers.authorization) : 'api:customer')
    if (customer) {
      if (req.method !== 'POST' || !tenant) return res.status(401).json({ error: '请填写有效的客户访问凭证' })
      if (req.body?.company !== undefined && !fromWorkbench)
        return res.json(scrub(await cloudPortfolio(req, res)))
    } else if (production && process.env.BID_REQUIRE_ADMIN_LOGIN === '1' && !authorize(req, res, resource))
      return
    if (resource === 'meta') return res.json(await route('GET', 'meta'))
    const trial = req.method === 'POST' && resource.match(/^projects\/([\w-]+)\/tender$/)?.[1]
    const result = await workspaceStep({
      resource: trial ? 'customer' : resource,
      tenant: trial ? 'admin:trial' : tenant,
      body: trial ? { ...req.body, id: trial } : req.body,
      read: async () => {
        const stored = await readBlob(key, { access: 'private', useCache: false })
        return {
          etag: stored?.blob.etag,
          docs: stored
            ? JSON.parse(gunzipSync(Buffer.from(await new Response(stored.stream).arrayBuffer())).toString())
            : {},
        }
      },
      save: (docs, etag) =>
        saveBlob(key, gzipSync(JSON.stringify(docs)), {
          access: 'private',
          addRandomSuffix: false,
          contentType: 'application/gzip',
          ...(etag ? { ifMatch: etag } : {}),
        }),
      execute: async (body, exists) => {
        if (!exists) await initialize()
        if (customer) return customerRequest(tenant, body)
        if (trial) return adminTender(trial, body)
        const value = await route(req.method, resource, body)
        if (req.method === 'POST')
          put('audit', { who: 'admin', action: 'POST', allowed: true, target: '/api/' + resource }, true)
        return { value, changed: req.method === 'POST' }
      },
    })
    return res.json(scrub(result))
  } catch (e) {
    if (e.name === 'BlobPreconditionFailedError')
      return res.status(409).json({ error: '另一个任务已保存变更，请刷新后重试' })
    return res.status(e.status || 400).json({ error: message(e) })
  } finally {
    await flush()
  }
}
