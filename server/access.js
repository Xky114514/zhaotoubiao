import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { env } from '../core/model.js'
import { put, find, get } from '../core/store.js'
import { hash, uid } from '../core/source.js'
import { submit, status, retry } from '../core/bids.js'

const rand = () => randomBytes(32).toString('hex')
function operatorKey() {
  if (env.BID_ADMIN_KEY) return env.BID_ADMIN_KEY
  const file = new URL('../.local/admin.key', import.meta.url)
  mkdirSync(new URL('.', file), { recursive: true })
  if (!existsSync(file)) writeFileSync(file, rand(), { mode: 0o600, flag: 'wx' })
  return readFileSync(file, 'utf8').trim()
}
const equal = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  a.length > 0 &&
  timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
const cookie = (req, k) =>
  req.headers.cookie
    ?.split(/;\s*/)
    .find((x) => x.startsWith(k + '='))
    ?.slice(k.length + 1)
const bearer = (req) => req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]
const options = { httpOnly: true, sameSite: 'strict', path: '/' }
export function audit(who, action, target, allowed = true) {
  put('audit', { who, action, target, allowed }, true)
}
export function access(http) {
  const key = operatorKey(),
    sessions = new Map(),
    clients = JSON.parse(env.BID_CLIENTS || '{}')
  const staff = JSON.parse(env.BID_STAFF || '{}')
  const identify = (credential) =>
    equal(credential, key)
      ? 'admin'
      : ['reviewer', 'engineer', 'tester'].find((role) => equal(credential, staff[role]))
  http.post('/admin/session', (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (req.body?.logout) {
      sessions.delete(cookie(req, 'bid_admin'))
      res.clearCookie('bid_admin', options)
      return res.json({ ok: true })
    }
    const role = identify(req.body?.key)
    if (!role) {
      audit('unknown', '登录', 'admin', false)
      return res.status(401).json({ error: '管理员密钥无效' })
    }
    const token = rand()
    sessions.set(token, { role, expires: Date.now() + 86400000 })
    res.cookie('bid_admin', token, { ...options, maxAge: 86400000 })
    audit(role, '登录', 'admin')
    res.json({ ok: true })
  })
  http.use('/api', (req, res, next) => {
    const session = sessions.get(cookie(req, 'bid_admin'))
    const role = req.get('authorization')
      ? identify(bearer(req))
      : session?.expires > Date.now()
        ? session.role
        : null
    const path = req.path.slice(0, 180)
    if (!role) {
      audit('unknown', req.method, path, false)
      return res.status(401).json({ error: '请登录管理后台' })
    }
    const allowed =
      role === 'admin' ||
      (req.method === 'GET' && !/\/(?:draft\.(md|docx)|delivery\/|runs\/)/i.test(req.path)) ||
      (req.method === 'POST' &&
        (/^\/issues\/[\w-]+$/.test(req.path) ||
          (role === 'engineer' &&
            /^\/(?:agents\/\w+|calls\/[\w-]+\/replay|releases|probe)$/.test(req.path)) ||
          (role === 'tester' && /^\/(?:evaluations|datasets)$/.test(req.path))))
    if (!allowed) {
      audit(role, req.method, path, false)
      return res.status(403).json({ error: '当前岗位无权执行该操作' })
    }
    req.staffRole = role
    if (req.path !== '/meta' && !req.path.startsWith('/tasks/')) audit(role, req.method, path)
    next()
  })
  http.post('/v1/bids', (req, res) => {
    res.set('Cache-Control', 'no-store')
    const deny = (code, error) => {
      audit('client', '拒绝访问', '/v1/bids', false)
      return res.status(code).json({ error })
    }
    try {
      let tenant
      const token = bearer(req)
      if (req.get('authorization')) {
        tenant = Object.keys(clients).find((k) => equal(token, clients[k]))
        if (!tenant) return deny(401, '无效凭证')
        tenant = 'api:' + tenant
      } else {
        if (Object.keys(clients).length) return deny(401, '请使用客户访问凭证')
        let sid = cookie(req, 'bid_client')
        tenant = sid && find('browser', hash(sid))?.tenant
        if (!tenant) {
          sid = rand()
          tenant = 'web:' + uid()
          put('browser', { id: hash(sid), tenant }, true)
          res.cookie('bid_client', sid, { ...options, maxAge: 30 * 86400000 })
        }
      }
      const body = req.body || {}
      if (body.action === 'submit') {
        const b = submit(tenant, { ...body, key: req.get('idempotency-key') || body.key })
        audit(tenant, '提交', b.id)
        return res.status(202).json(status(b))
      }
      if (!['status', 'retry', 'download'].includes(body.action) || typeof body.id !== 'string')
        return deny(400, '操作或任务编号无效')
      const b = find('bid', body.id)
      if (!b || b.tenant !== tenant) return deny(404, '任务不存在')
      if (body.action === 'status') return res.json(status(b))
      audit(tenant, body.action, b.id)
      if (body.action === 'retry') return res.json(status(retry(b.id)))
      if (!b.delivery || b.status !== 'done') return res.status(409).json({ error: '暂无可交付的文件' })
      const d = get('delivery', b.delivery)
      if (body.version != null && body.version !== d.version)
        return res.status(409).json({ error: '版本已更新，请刷新任务' })
      return res.attachment('bid-v' + d.version + '.docx').send(Buffer.from(d.body, 'base64'))
    } catch (e) {
      res
        .status(e.status || 400)
        .json({
          error:
            e.status === 409
              ? '该请求编号已用于另一份文件'
              : e.message?.startsWith('文件') || e.message?.startsWith('需要有效')
                ? e.message
                : '请上传包含正文的 UTF-8 Markdown 文件（最多 100 万字符），并提供有效请求键。',
        })
    }
  })
}
