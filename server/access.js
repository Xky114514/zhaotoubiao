import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { env } from '../core/model.js'
import { put, find } from '../core/store.js'
import { hash, uid } from '../core/source.js'
import { wake } from '../core/bids.js'
import { customerRequest } from '../core/cloud-customer.js'
import { portfolioActions, portfolioRequest, portfolioTenant } from '../core/recommendations.js'
import { scrub } from '../core/ledger.js'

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
  const local = !process.env.VERCEL && env.VITE_LOCAL_NO_LOGIN === '1'
  const key = local ? null : operatorKey(),
    sessions = new Map(),
    clients = JSON.parse(env.BID_CLIENTS || '{}')
  const staff = JSON.parse(env.BID_STAFF || '{}')
  const identify = (credential) =>
    equal(credential, key)
      ? 'admin'
      : ['reviewer', 'engineer', 'tester'].find((role) => equal(credential, staff[role]))
  if (local) http.use((req,res,next) => {
    if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))
      return res.sendStatus(403)
    next()
  })
  http.post('/admin/session', (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (local) return res.json({ok:true})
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
    const role = local ? 'admin' : req.get('authorization')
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
      (req.method === 'GET' && !/\/runs\//i.test(req.path)) ||
      (req.method === 'POST' &&
        ((/^\/projects\/[\w-]+\/tender$/.test(req.path) &&
          ['analysis', 'status', 'source', 'export'].includes(req.body?.action) &&
          !req.body?.advance) ||
          /^\/issues\/[\w-]+$/.test(req.path) ||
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
  http.post('/v1/bids', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const deny = (code, error) => {
      audit('client', '拒绝访问', '/v1/bids', false)
      return res.status(code).json({ error })
    }
    try {
      let tenant
      const token = bearer(req)
      if (!local && req.get('authorization')) {
        tenant = Object.keys(clients).find((k) => equal(token, clients[k]))
        if (!tenant) return deny(401, '无效凭证')
        tenant = 'api:' + tenant
      } else {
        if (!local && Object.keys(clients).length) return deny(401, '请使用客户访问凭证')
        const crossPort = req.headers.origin && req.headers.origin !== 'http://' + (req.headers.host || '')
        if (crossPort) {
          tenant = 'api:customer'
        } else {
          let sid = cookie(req, 'bid_client')
          tenant = sid && find('browser', hash(sid))?.tenant
          if (!tenant) {
            sid = rand()
            tenant = 'web:' + uid()
            put('browser', { id: hash(sid), tenant }, true)
            res.cookie('bid_client', sid, { ...options, maxAge: 30 * 86400000 })
          }
        }
      }
      const body = req.body || {}
      if (portfolioActions.has(body.action)) return res.json(scrub(await portfolioRequest(tenant, body, wake)))
      if (body.company !== undefined) {
        if (body.action === 'submit') return deny(400, '请先解析文件再启动做标')
        tenant = portfolioTenant(tenant, body.company)
      }
      const result = await customerRequest(
        tenant,
        { ...body, key: req.get('idempotency-key') || body.key },
        wake,
      )
      return res.status(body.action === 'submit' ? 202 : 200).json(scrub(result.value))
    } catch (e) {
      return deny(e.status || 400, scrub(e.message || '操作失败'))
    }
  })
}
