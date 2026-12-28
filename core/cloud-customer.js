import { customerAction } from './analysis.js'
import { atomic } from './store.js'
import { createHash, timingSafeEqual } from 'node:crypto'
import { status, submit, advanceBid, retry } from './bids.js'
import { find, list, put } from './store.js'

export function customerTenant(header, expected = process.env.BID_CUSTOMER_SHA256) {
  const token = header?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token || !/^[a-f0-9]{64}$/.test(expected || '')) return null
  const digest = createHash('sha256').update(token).digest()
  return timingSafeEqual(digest, Buffer.from(expected, 'hex')) ? 'api:customer' : null
}
function deny(status, message) {
  throw Object.assign(Error(message), { status })
}
export async function customerRequest(tenant, body = {}, enqueue = null) {
  if (!tenant) deny(401, '请填写客户访问凭证')
  const { action, id } = body
  if (action === 'history') {
    const rows = list('bid')
      .filter((x) => x.tenant === tenant)
      .sort((a, b) => Date.parse(b.updated || b.created || 0) - Date.parse(a.updated || a.created || 0))
      .slice(0, 60)
      .map((x) => ({
        id: x.id,
        engine: x.engine || 3,
        analysisMode: x.analysisMode || 'tech',
        filename: x.filename,
        origin: x.origin,
        status: x.status,
        paused: !!x.paused,
        updated: Date.parse(x.updated || x.created || 0) || Date.now(),
        created: x.created,
      }))
    return { value: rows, changed: false }
  }
  let bid
  if (action === 'submit') {
    try {
      bid = submit(tenant, body, enqueue)
    } catch (e) {
      if (e.status === 409) deny(409, '请求键已用于其他文件')
      deny(400, '请上传含有效正文的 UTF-8 Markdown 文件（最多 100 万字符）')
    }
  } else {
    if (
      typeof id !== 'string' ||
      ![
        'status',
        'pause',
        'resume',
        'retry',
        'selectPackages',
        'analysis',
        'source',
        'confirm',
        'generateOutline',
        'saveOutline',
        'runCommercial',
        'runTechnical',
        'revise',
        'resolve',
        'export',
      ].includes(action)
    )
      deny(400, '无效的任务请求')
    bid = find('bid', id)
    if (!bid || bid.tenant !== tenant) deny(404, '任务不存在')
    if (action === 'status') {
      const changed = !enqueue && body.advance === true && ['queued', 'running'].includes(bid.status)
      if (changed) bid = await advanceBid(bid)
      return { value: status(bid), changed }
    }
    if (bid.engine === 4) {
      const result = atomic(() => customerAction(bid, body))
      if (result.changed) enqueue?.()
      return result
    }
    if (action !== 'retry') deny(400, '历史任务不支持此操作')
    bid = retry(id, false, enqueue)
  }
  put('audit', { who: tenant, action, target: bid.id, allowed: true }, true)
  return { value: status(bid), changed: true }
}

export async function adminTender(id, body, enqueue = null) {
  const bid = find('bid', id)
  if (bid?.engine !== 4) deny(404, '任务不存在')
  const trial = bid.tenant === 'admin:trial'
  if (
    !['analysis', 'status', 'source', 'export'].includes(body.action) &&
    (!trial || !['revise', 'resolve', 'confirm', 'generateOutline', 'selectPackages', 'retry'].includes(body.action))
  )
    deny(403, '客户任务只能由客户操作')
  return customerRequest(bid.tenant, { ...body, id, advance: trial && body.advance === true }, enqueue)
}
