import { get as readBlob, put as saveBlob } from '@vercel/blob'
import { gzipSync, gunzipSync } from 'node:zlib'
import { scoped, put, get, message } from '../core/store.js'
import { check, split } from '../core/source.js'
import { prompts, modelDefault, availability } from '../core/model.js'
import { flush, langfuseStatus } from '../core/langfuse.js'
import {
  view,
  project,
  projects,
  createProject,
  restore,
  run,
  standalone,
  exportDraft,
} from '../core/workflow.js'
import { seed, datasets, evaluate, candidate, publish } from '../core/eval.js'

const key = 'bid-studio/preview-v1.json.gz'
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
  const [type, id, op] = url.replace(/^\/api\//, '').split('/')
  if (method === 'GET') {
    switch (type) {
      case 'meta':
        return { prompts, modelDefault, availability, langfuse: await langfuseStatus(true), hosted: true }
      case 'projects':
        if (op === 'draft.md') return exportDraft(id)
        if (op === 'candidate') return candidate(id)
        return id ? view(id) : projects()
      case 'versions':
        return get('version', id)
      case 'datasets':
        return id ? get('dataset', id) : datasets()
      case 'tasks':
        return get('task', id)
      case 'evaluations':
        return get('report', id)
    }
  }
  if (method === 'POST') {
    if (type === 'split') return split(b.markdown)
    if (type === 'projects' && !id)
      return createProject({ name: b.name, markdown: b.markdown, config: b.config })
    if (type === 'projects' && op === 'restore') return restore(id, b.version)
    if (type === 'projects' && op === 'run') return advance({ project: id, kind: 'workflow' }, b)
    if (type === 'tasks' && op === 'advance') {
      const t = get('task', id)
      if (!t.advance) return t
      check(t.checkpoint === project(t.project).attempt, '此任务已被后续版本替代')
      return advance(t, { resume: true })
    }
    if (type === 'datasets') return publish(b)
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
  // Only protected Vercel previews may use this shared single-team workspace.
  if (process.env.VERCEL_ENV !== 'preview') return res.status(403).json({ error: '仅限受保护的预览环境' })
  if (req.headers.origin && req.headers.origin !== 'https://' + req.headers.host)
    return res.status(403).json({ error: '禁止跨站请求' })
  if (req.method === 'POST' && !req.headers['content-type']?.startsWith('application/json'))
    return res.status(415).json({ error: '仅接受 JSON' })
  try {
    const url = new URL(req.url, 'https://localhost')
    const path = req.query?.path || url.searchParams.get('path') || url.pathname
    const resource = String(path).replace(/^\/?api\//, '')
    if (resource === 'meta') return res.json(await route('GET', 'meta'))
    const stored = await readBlob(key, { access: 'private', useCache: false })
    const docs = stored
      ? JSON.parse(gunzipSync(Buffer.from(await new Response(stored.stream).arrayBuffer())).toString())
      : {}
    const result = await scoped(docs, async () => {
      if (!stored) await initialize()
      const value = await route(req.method, resource, req.body)
      if (req.method === 'POST' || !stored) {
        const payload = gzipSync(JSON.stringify(docs))
        await saveBlob(key, payload, {
          access: 'private',
          addRandomSuffix: false,
          contentType: 'application/gzip',
          ...(stored ? { ifMatch: stored.blob.etag } : {}),
        })
      }
      return value
    })
    if (typeof result === 'string') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="draft.md"')
      return res.send(result)
    }
    return res.json(result)
  } catch (e) {
    if (e.name === 'BlobPreconditionFailedError')
      return res.status(409).json({ error: '另一个任务已保存变更，请刷新后重试' })
    return res.status(400).json({ error: message(e) })
  } finally {
    await flush()
  }
}
